// Drachensinn for Windows. Build with the .NET Framework C# compiler, /codepage:65001.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyVersion("0.6.2.0")]
internal sealed class DrachenohrPanel : Form
{
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    const string Demo = "http://127.0.0.1:4318/eye/";
    const string DemoReady = "Drachenauge 声画切片  " + Demo;
    const string Extensions = "chrome://extensions/";
    static readonly Color Ink = Color.FromArgb(11, 22, 34);
    static readonly Color Paper = Color.FromArgb(237, 247, 251);
    static readonly Color Muted = Color.FromArgb(177, 199, 212);
    static readonly Color Mint = Color.FromArgb(121, 245, 204);
    static readonly Color Amber = Color.FromArgb(255, 190, 108);
    static readonly Color Line = Color.FromArgb(40, 67, 85);
    readonly float scale;
    readonly Panel page = new Panel();
    readonly Label notice;
    readonly Timer erase = new Timer { Interval = 60000 };
    readonly Button demoButton;
    uint keyClipboard;
    Process child;

    [STAThread]
    static void Main()
    {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = new DrachenohrPanel()) Application.Run(window);
    }

    int Px(int v) { return (int)Math.Round(v * scale); }
    T Put<T>(T c, int x, int y, int w, int h) where T : Control
    {
        c.SetBounds(Px(x), Px(y), Px(w), Px(h));
        page.Controls.Add(c);
        return c;
    }
    Font Face(int pixels, bool bold)
    {
        return new Font("Microsoft YaHei UI", Px(pixels),
                        bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel);
    }
    Label Caption(string value, int x, int y, int w, int h, int size, Color color, bool bold = false)
    {
        return Put(new Label {
            Text = value, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false,
            Font = Face(size, bold), ForeColor = color, AutoEllipsis = true
        }, x, y, w, h);
    }
    Button ActionButton(string title, int x, int y, int w, EventHandler action, bool primary = false)
    {
        var b = new Button {
            Text = title, FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand,
            ForeColor = primary ? Ink : Mint,
            BackColor = primary ? Mint : Color.FromArgb(17, 43, 55),
            Font = Face(14, true), UseVisualStyleBackColor = false
        };
        b.FlatAppearance.BorderSize = 0;
        b.FlatAppearance.MouseOverBackColor = primary ? Color.FromArgb(158, 255, 222) : Color.FromArgb(26, 68, 79);
        b.FlatAppearance.MouseDownBackColor = primary ? Color.FromArgb(99, 211, 180) : Line;
        b.Click += action;
        return Put(b, x, y, w, 38);
    }
    void Step(string number, string title, int top, string description)
    {
        Put(new Panel { BackColor = Line }, 30, top, 538, 1);
        Caption(number, 30, top + 14, 38, 28, 16, Mint, true);
        Caption(title, 68, top + 14, 498, 28, 17, Paper, true);
        Caption(description, 68, top + 46, 498, 46, 14, Muted);
    }
    public DrachenohrPanel()
    {
        Text = "Drachensinn Companion  ·  龙之感知";
        AutoScaleMode = AutoScaleMode.None;
        using (var g = CreateGraphics()) scale = Math.Max(1f, g.DpiX / 96f);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        BackColor = Ink;
        AutoScroll = true;
        var screen = Screen.FromPoint(Cursor.Position).WorkingArea;
        page.Size = new Size(Px(600), Px(690));
        ClientSize = new Size(Math.Min(screen.Width - Px(22), page.Width + SystemInformation.VerticalScrollBarWidth),
                              Math.Min(screen.Height - Px(68), page.Height));
        Controls.Add(page);
        if (ClientSize.Height >= page.Height && ClientSize.Width > page.Width) Width -= ClientSize.Width - page.Width;
        try {
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            using (var png = Image.FromFile(Path.Combine(Root, "extension", "icon128.png"))) {
                var picture = Put(new PictureBox { SizeMode = PictureBoxSizeMode.Zoom, Image = new Bitmap(png) },
                                     30, 22, 54, 54);
                picture.Disposed += delegate { picture.Image.Dispose(); };
            }
        } catch (Exception) { /* The panel is still useful if an icon is missing. */ }
        Caption("龙之感知   Companion   0.6.2", 98, 15, 466, 35, 22, Paper, true);
        string status;
        try { status = File.ReadAllText(Path.Combine(Root, "codex-status.txt"), Encoding.UTF8).Trim(); }
        catch (Exception) { status = "请确认本机 Codex 已添加 drachenohr 服务。"; }
        Caption(status, 98, 49, 466, 39, 13, Muted);
        Step("01", "加载 Chrome 扩展", 98,
             "已加载 0.6.2 可跳过。打开「开发者模式」。\n点击「加载已解压的扩展程序」，选择扩展路径并确认。");
        ActionButton("打开扩展管理页", 68, 199, 164, OpenExtensions);
        ActionButton("复制扩展路径", 244, 199, 148, CopyPath);
        Step("02", "ChatGPT 网页版   ·   无需 Codex", 254,
             "刷新 B 站视频页，向可使用 Chrome 工具的助手发送 BV 链接。\n默认提供带原声的 WebM 和 WAV，无需录音或桌面共享。");
        demoButton = ActionButton("打开声画演示", 68, 355, 164, OpenDemo, true);
        ActionButton("打开 ChatGPT", 244, 355, 148, delegate {
            if (!Chrome("https://chatgpt.com/")) Say("请在 Chrome 中打开 https://chatgpt.com/ 。", true);
        });
        Caption("原页自动准备声画", 404, 351, 164, 46, 13, Muted);
        Step("03", "本机 MCP   ·   可选", 410,
             "接入后新建会话。watch_bilibili 可交接原页 WebM，需要同机的\nChrome 工具和视频理解能力。无需开启桌面音频共享。");
        Caption("hear_latest 只读取已手动共享的标签页音频。请先在扩展中允许\nMCP 共享并开始采集，连续播放满 30 秒后再读取。", 68, 505, 498, 46, 14, Muted);
        ActionButton("打开使用说明", 68, 565, 164, delegate {
            try { Process.Start(new ProcessStartInfo(Path.Combine(Root, "Windows 使用说明.txt")) { UseShellExecute = true }); }
            catch { Say("请在安装目录中打开 Windows 使用说明.txt。", true); }
        });
        ActionButton("复制配对码", 244, 565, 148, CopyKey);
        ActionButton("自动连接设置", 404, 565, 148, ConfigureHost);
        Put(new Panel { BackColor = Line }, 30, 623, 538, 1);
        notice = Caption("页面内的声画片段可由网页及获准访问的助手读取。\nMCP 共享期间，客户端可多次读取标签页声音并转交远程模型。", 30, 633, 538, 46, 13, Amber);
        erase.Tick += delegate { ClearKey(); };
    }
    void ConfigureHost(object sender, EventArgs args)
    {
        try {
            bool enabled = ChromeHost.Registered(Root);
            string question = enabled ?
                "要撤销本机 Chrome 自动连接注册吗？\n请先停止采集。撤销后仍可使用网页版或手动配对。" :
                "要为当前用户注册 Chrome 本地通信程序吗？\n浏览器中仍需单独允许共享音频。";
            if (MessageBox.Show(this, question, Text, MessageBoxButtons.YesNo,
                MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            if (enabled) ChromeHost.Unregister(Root);
            else ChromeHost.Register(Root);
            Say(enabled ? "已撤销自动连接注册。现有采集请在扩展中停止。" : "已注册自动连接。请在视频页打开扩展。");
        } catch (Exception ex) { Say(ex.Message, true); }
    }
    void Say(string message, bool warning = false)
    {
        notice.ForeColor = warning ? Amber : Mint;
        notice.Text = message;
        ScrollControlIntoView(notice);
    }
    void Copy(string value, string message)
    {
        try {
            Clipboard.SetText(value);
            Say(message);
        } catch (ExternalException) { Say("剪贴板正忙，请稍后重试。", true); }
    }
    void CopyPath(object sender, EventArgs e)
    {
        string path = Path.Combine(Root, "extension");
        if (!File.Exists(Path.Combine(path, "manifest.json"))) { Say("扩展文件不完整，请重新安装。", true); return; }
        Copy(path, "已复制扩展路径。请在选择文件夹时粘贴。");
    }
    void ClearKey()
    {
        erase.Stop();
        try {
            if (keyClipboard != 0 && GetClipboardSequenceNumber() == keyClipboard) Clipboard.Clear();
        } catch (ExternalException) { Say("剪贴板正忙，请自行清除配对码。", true); }
        keyClipboard = 0;
    }
    async void CopyKey(object sender, EventArgs e)
    {
        try {
            string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                                       ".drachenohr", "pairing-key");
            if (!File.Exists(path)) {
                var start = new ProcessStartInfo(Path.Combine(Root, "node.exe"), "src/pair.js") {
                    WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true,
                    RedirectStandardOutput = true, RedirectStandardError = true
                };
                start.EnvironmentVariables.Remove("NODE_OPTIONS");
                start.EnvironmentVariables.Remove("NODE_PATH");
                using (var process = Process.Start(start)) {
                    if (!await Task.Run(() => process.WaitForExit(10000))) {
                        process.Kill();
                        throw new TimeoutException();
                    }
                    if (process.ExitCode != 0) throw new InvalidDataException();
                }
                if (IsDisposed || Disposing) return;
            }
            string key = File.ReadAllText(path, Encoding.UTF8).Trim();
            if (!Regex.IsMatch(key, "^[0-9a-f]{32}$")) throw new InvalidDataException();
            var data = new DataObject();
            data.SetData(DataFormats.UnicodeText, false, key);
            // Keep the pairing code out of Windows clipboard history and cloud sync.
            data.SetData("ExcludeClipboardContentFromMonitorProcessing", false, new MemoryStream(new byte[4]));
            data.SetData("CanIncludeInClipboardHistory", false, new MemoryStream(new byte[4]));
            data.SetData("CanUploadToCloudClipboard", false, new MemoryStream(new byte[4]));
            Clipboard.SetDataObject(data, true);
            keyClipboard = GetClipboardSequenceNumber();
            erase.Stop();
            erase.Start();
            Say("配对码仅粘贴到本机扩展，勿发给他人。60 秒后或关闭助手时清除。");
        } catch (ExternalException) { Say("剪贴板正忙，请稍后重试。", true); }
          catch (Exception) { if (!IsDisposed && !Disposing) Say("无法读取配对码，请检查用户目录下的 .drachenohr 文件夹。", true); }
    }
    static bool Chrome(string address)
    {
        foreach (var folder in new [] { Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86,
                                        Environment.SpecialFolder.LocalApplicationData }) {
            var basePath = Environment.GetFolderPath(folder);
            if (String.IsNullOrEmpty(basePath)) continue;
            string exe = Path.Combine(basePath, "Google", "Chrome", "Application", "chrome.exe");
            if (!File.Exists(exe)) continue;
            try {
                using (Process.Start(new ProcessStartInfo(exe, address) { UseShellExecute = false })) {}
                return true;
            } catch (Exception) { /* Try the next standard installation location. */ }
        }
        return false;
    }
    void OpenExtensions(object sender, EventArgs e)
    {
        if (Chrome(Extensions)) Say("若页面未打开，请在 Chrome 地址栏输入 chrome://extensions/ 。");
        else Copy(Extensions, "未找到 Chrome，已复制扩展管理页地址。请粘贴至 Chrome 地址栏。");
    }
    async void OpenDemo(object sender, EventArgs e)
    {
        demoButton.Enabled = false;
        try {
            if (child == null || child.HasExited) {
                StopDemo();
                var start = new ProcessStartInfo(Path.Combine(Root, "node.exe"), "demo/server.js") {
                    WorkingDirectory = Root, UseShellExecute = false,
                    CreateNoWindow = true, RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8
                };
                start.EnvironmentVariables.Remove("NODE_OPTIONS");
                start.EnvironmentVariables.Remove("NODE_PATH");
                child = Process.Start(start);
                var line = child.StandardOutput.ReadLineAsync();
                var done = await Task.WhenAny(line, Task.Delay(8000));
                if (IsDisposed || Disposing) return;
                if (done != line || (await line) != DemoReady || child.HasExited) {
                    StopDemo();
                    Say("演示启动失败。请确认本机 4318 端口空闲，或关闭已打开的演示助手。", true);
                    return;
                }
            }
            if (Chrome(Demo)) Say("请保持助手开启。演示共 24 秒、两个场景。");
            else Copy(Demo, "未找到 Chrome，已复制演示地址。请在 Chrome 中打开并保持助手开启。");
        } catch (Exception) {
            StopDemo();
            if (!IsDisposed && !Disposing) Say("无法启动本地演示。请检查安装文件与 4318 端口。", true);
        } finally { if (!IsDisposed && !Disposing) demoButton.Enabled = true; }
    }
    void StopDemo()
    {
        if (child == null) return;
        try { if (!child.HasExited) child.Kill(); }
        catch (InvalidOperationException) { }
        catch (System.ComponentModel.Win32Exception) { }
        child.Dispose();
        child = null;
    }
    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        StopDemo();
        ClearKey();
        erase.Dispose();
        base.OnFormClosed(e);
    }
}
