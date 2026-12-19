using System;
using System.Collections.Generic;
using System.Drawing;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Drachensinn · 龙之感知 Windows 安装程序")]
[assembly: AssemblyProduct("Drachensinn")]
[assembly: AssemblyVersion("0.6.2.0")]

internal static class Setup {
    const string Title = "Drachensinn · 龙之感知";
    const string Marker = ".installed-0.6.2";
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string Parent = Path.Combine(Local, "Programs");
    static readonly string Home = Path.Combine(Parent, "Drachensinn-0.6.2");
    static readonly string Browser = Path.Combine(Parent, "Drachensinn-Browser-0.6.2");
    static readonly string App = Path.Combine(Home,"Drachensinn.exe");
    static readonly Encoding Utf8 = new UTF8Encoding(false);

    static bool HasCodex() {
        // Discovery only. Do not run any client unless the user selects registration.
        try {
            string bin = Path.Combine(Local, "OpenAI", "Codex", "bin");
            if (Directory.Exists(bin) && Directory.EnumerateDirectories(bin).Any(d => File.Exists(Path.Combine(d, "codex.exe"))))
                return true;
        } catch (Exception) { }
        var dirs = new List<string>((Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'));
        dirs.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"npm"));
        dirs.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".local","bin"));
        foreach (string raw in dirs) {
            try {
                string dir = raw.Trim('"');
                if (dir.Length < 3 || dir[1] != ':' || (dir[2] != '\\' && dir[2] != '/')) continue;
                if (File.Exists(Path.Combine(dir, "codex.exe")) ||
                    File.Exists(Path.Combine(dir, @"node_modules\@openai\codex\bin\codex.js"))) return true;
            } catch (ArgumentException) { }
        }
        return false;
    }
    static bool IsLink(string path) { return (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0; }
    static string Digest(Stream stream) {
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "");
    }
    static void Unpack(string dir, bool exists, bool companion) {
        string prefix = Path.GetFullPath(dir) + Path.DirectorySeparatorChar;
        using (Stream data = Assembly.GetExecutingAssembly().GetManifestResourceStream("files.zip")) {
            if (Digest(data) != Payload.Hash) throw new InvalidDataException("安装包校验失败，请重新下载。");
            data.Position = 0;
            using (var zip = new ZipArchive(data, ZipArchiveMode.Read)) {
                foreach (var item in zip.Entries) {
                    if (!companion && (!item.FullName.StartsWith("extension/", StringComparison.Ordinal) ||
                        item.FullName.StartsWith("extension/watch.", StringComparison.Ordinal))) continue;
                    string name = item.FullName.Replace('/',Path.DirectorySeparatorChar);
                    string dst = Path.GetFullPath(Path.Combine(dir, name));
                    if (!dst.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) || name.Contains(":") || Path.IsPathRooted(name))
                        throw new InvalidDataException("文件路径无效。");
                    using (Stream input = item.Open()) {
                        if (exists) {
                            if (!File.Exists(dst) || IsLink(dst) || new FileInfo(dst).Length != item.Length)
                                throw new IOException("安装目录已有其他内容，已保留。请先备份并移走旧目录。\n" + dir);
                            for (string folder = Path.GetDirectoryName(dst); folder.StartsWith(prefix,StringComparison.OrdinalIgnoreCase); folder = Path.GetDirectoryName(folder))
                                if (IsLink(folder)) throw new IOException("安装目录包含链接，已保留原文件。");
                            using (var file = File.OpenRead(dst))
                                if (Digest(input) != Digest(file)) throw new IOException("已有文件与安装包不一致，已保留。\n" + dst);
                        } else {
                            Directory.CreateDirectory(Path.GetDirectoryName(dst));
                            using (Stream output = new FileStream(dst,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                                input.CopyTo(output);
                        }
                    }
                }
            }
        }
    }
    static void Extract(bool companion) {
        string dest = companion ? Home : Browser;
        Directory.CreateDirectory(Parent);
        if (Directory.Exists(dest)) {
            if (IsLink(dest) || !File.Exists(Path.Combine(dest, Marker)))
                throw new IOException("此目录已有其他文件，已保留。请先备份并移走旧目录。\n" + dest);
            Unpack(dest,true,companion);
            return;
        }
        string stage = Path.Combine(Parent,"Drachensinn.new-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try {
            Unpack(stage,false,companion);
            File.WriteAllText(Path.Combine(stage,Marker),Payload.Hash,Utf8);
            Directory.Move(stage,dest);
        } finally {
            if (Directory.Exists(stage) && !IsLink(stage)) Directory.Delete(stage,true);
        }
    }
    static void Shortcut(Environment.SpecialFolder folder) {
        string dir = Environment.GetFolderPath(folder);
        if (String.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return;
        string link = Path.Combine(dir,"Drachensinn Companion 0.6.2.lnk");
        if (File.Exists(link)) return;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic shortcut = shell.CreateShortcut(link);
        shortcut.TargetPath = App;
        shortcut.WorkingDirectory = Home;
        shortcut.Description = "龙之感知 0.6.2 · 浏览器声画扩展与可选本机 MCP";
        shortcut.IconLocation = App + ",0";
        shortcut.Save();
    }
    static int Install(bool companion, bool codex, Action<string> say) {
        say("正在校验安装包并准备文件…");
        Extract(companion);
        if (!companion) return 0;
        say("正在注册 Chrome 本地通信程序…");
        ChromeHost.Register(Home, true);
        if (codex) say("正在配置当前用户的 Codex…");
        var psi = new ProcessStartInfo(Path.Combine(Home,"node.exe"),codex ? "configure.cjs" : "configure.cjs --skip-codex") {
            WorkingDirectory = Home, UseShellExecute = false, CreateNoWindow = true
        };
        psi.EnvironmentVariables.Remove("NODE_OPTIONS");
        psi.EnvironmentVariables.Remove("NODE_PATH");
        int result;
        using (var child = Process.Start(psi)) {
            if (!child.WaitForExit(135000)) {
                child.Kill();
                throw new TimeoutException("配置超时，请检查 Codex 设置并重试。");
            }
            result = child.ExitCode;
        }
        if (result != 0 && result != 3) throw new IOException("配置未完成，请检查安装目录的写入权限。");
        say("正在创建快捷方式…");
        foreach (var folder in new [] {Environment.SpecialFolder.Programs,Environment.SpecialFolder.DesktopDirectory}) {
            try { Shortcut(folder); }
            catch { if (result == 0) result = 4; }
        }
        return result;
    }
    static void BrowserInstructions(Form f) {
        var text = "扩展文件已就绪。请在 chrome://extensions/ 启用「开发者模式」，\n点击「加载已解压的扩展程序」。已加载 0.6.2 可跳过。\n\n" +
                   Path.Combine(Browser,"extension") +
                   "\n\n刷新 B 站视频页。支持的页面默认提供含原声的 WebM 和独立 WAV。\n网页及获准访问的助手可读取片段，无需开启录音或桌面共享。\n\n是否复制扩展路径？";
        if (MessageBox.Show(f,text,Title,MessageBoxButtons.YesNo,MessageBoxIcon.Information) == DialogResult.Yes) {
            try { Clipboard.SetText(Path.Combine(Browser,"extension")); }
            catch (System.Runtime.InteropServices.ExternalException) { MessageBox.Show(f,"剪贴板正忙，请使用安装窗口中的路径。",Title); }
        }
    }
    static int Interactive() {
        var dark = Color.FromArgb(16,38,50);
        var teal = Color.FromArgb(9,103,101);
        bool detected = HasCodex();
        int code = 1;
        using (var f = new Form()) {
            f.Font = new Font("Microsoft YaHei UI",10f);
            f.Text = Title + "   /   安装";
            f.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            f.StartPosition = FormStartPosition.CenterScreen;
            f.AutoScaleDimensions = new SizeF(96,96);
            f.AutoScaleMode = AutoScaleMode.Dpi;
            f.FormBorderStyle = FormBorderStyle.FixedDialog;
            f.MaximizeBox = false;
            f.BackColor = Color.White;
            f.ForeColor = dark;
            f.ClientSize = new Size(565,450);
            var head = new Panel { BackColor = dark, Bounds = new Rectangle(0,0,565,90) };
            head.Controls.Add(new PictureBox {Image= f.Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Bounds = new Rectangle(26,18,54,54)});
            head.Controls.Add(new Label {Text=Title, ForeColor=Color.White, Font = new Font(f.Font.FontFamily,16f,FontStyle.Bold), Bounds = new Rectangle(96,15,430,40)});
            head.Controls.Add(new Label {Text="0.6.2    /    Windows x64    /    仅当前用户", ForeColor=Color.FromArgb(121,245,204), Bounds=new Rectangle(97,53,438,28)});
            var desc = new Label {Text=detected ? "检测到 Codex。只看 B 站视频，选择 Browser 即可。" : "B 站原页声画只需浏览器扩展，无需安装桌面组件。", Bounds = new Rectangle(26,108,520,28)};
            var lite = new RadioButton {Text="Browser    浏览器扩展", Checked=true, Bounds = new Rectangle(28,143,510,28)};
            var liteInfo = new Label {Text="仅解压 Chrome 扩展。包含 WebM 声画和 WAV 原声。", ForeColor=teal, Bounds = new Rectangle(47,174,490,25)};
            var full = new RadioButton {Text="Companion    扩展、桌面助手和本地 MCP 服务", Bounds = new Rectangle(28,206,510,28)};
            var fullInfo = new Label {Text="注册或升级 Chrome 本地通信程序，创建本版本的快捷方式。", ForeColor=teal, Bounds = new Rectangle(47,236,490,25)};
            var check = new CheckBox {Text="为 Codex 添加 drachenohr 服务或升级旧版默认配置", Bounds = new Rectangle(49,260,490,30)};
            var dest = new TextBox {ReadOnly=true, BorderStyle=BorderStyle.FixedSingle, Bounds=new Rectangle(28,305,508,30), BackColor=Color.White};
            var status = new Label {Text="完成后需在 Chrome 手动加载扩展。", Font = new Font(f.Font.FontFamily,9f), Bounds=new Rectangle(26,345,510,30)};
            var bar = new ProgressBar { Visible=false, Style=ProgressBarStyle.Marquee,Bounds=new Rectangle(28,399,270,5)};
            var go = new Button {FlatStyle=FlatStyle.Flat, BackColor=teal, ForeColor=Color.White,Bounds=new Rectangle(345,380,191,48),Cursor=Cursors.Hand};
            go.FlatAppearance.BorderSize = 0;
            Action sync = () => {
                check.Enabled = full.Checked;
                go.Text = full.Checked ? "安装 Companion" : "准备 Browser";
                dest.Text = full.Checked ? Home : Path.Combine(Browser,"extension");
                dest.SelectionStart=0;
            };
            full.CheckedChanged += delegate { sync(); };
            sync();
            f.Controls.AddRange(new Control[]{head,desc,lite,liteInfo,full,fullInfo,check,dest,status,bar,go});
            f.AcceptButton=go;
            f.FormClosing += (s,e) => { if (!go.Enabled && e.CloseReason == CloseReason.UserClosing) e.Cancel = true; };
            go.Click += async delegate {
                bool companion = full.Checked;
                bool register = companion && check.Checked;
                go.Enabled = check.Enabled = lite.Enabled = full.Enabled = false;
                go.Text = "正在安装";
                bar.Visible = true;
                try {
                    code = await Task.Run(() => Install(companion, register, msg => f.BeginInvoke((Action)(() => status.Text=msg))));
                    if (companion) {
                        if (code == 3) MessageBox.Show(f,File.ReadAllText(Path.Combine(Home,"codex-status.txt")) + "\n" + Path.Combine(Home,"Windows 使用说明.txt"),Title);
                        if (code == 4) MessageBox.Show(f,"快捷方式创建不完整。可从此位置启动助手。\n" + App,Title);
                        Process.Start(new ProcessStartInfo(App){WorkingDirectory=Home,UseShellExecute=false});
                    } else {
                        BrowserInstructions(f);
                    }
                    go.Enabled = true;
                    f.Close();
                } catch(Exception ex) {
                    go.Enabled = lite.Enabled = full.Enabled = true;
                    sync();
                    bar.Visible = false;
                    status.Text = "未完成全部步骤。";
                    code=1; MessageBox.Show(f,ex.Message,Title,MessageBoxButtons.OK,MessageBoxIcon.Warning);
                }
            };
            Application.Run(f);
        }
        return code;
    }
    [STAThread] static int Main(string[] args) {
        bool quiet = args.Contains("--quiet");
        try {
            if (quiet) {
                bool companion = args.Contains("--companion");
                bool codex = args.Contains("--register-codex");
                if (args.Except(new [] {"--quiet","--browser","--companion","--skip-codex","--register-codex"}).Any() ||
                    (args.Contains("--browser") && companion) ||
                    (codex && (!companion || args.Contains("--skip-codex")))) return 1;
                return Install(companion,codex,_ => {});
            }
            if (args.Length != 0) return 1;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            return Interactive();
        } catch(Exception ex) {
            if (!quiet) MessageBox.Show(ex.Message,Title,MessageBoxButtons.OK,MessageBoxIcon.Error);
            return 1;
        }
    }
}
