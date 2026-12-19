using System;
using System.IO;
using System.Security.Cryptography;
using Microsoft.Win32;

// Only the installer may migrate a stock registration. The
// assistant can toggle its own registration but cannot take over another.
internal static class ChromeHost
{
    const string HostKey = @"Software\Google\Chrome\NativeMessagingHosts\org.drachenohr.companion";
    // SHA-256 of each embedded files.zip and the shared native-host.json.
    const string Marker020 = "5031408DB32FD162C316848EC2D85873E14F8AFFCDC2BF18D06BB610A2271851";
    const string Marker021 = "6A0A77D550B10E0D627C98E3C2C7C5A2D757EC5C423023C1A1BECDC7A16AB96A";
    const string Marker030 = "29A62BA0853AF94DB7C3FC000329D25BF20C08D2D79B94C2DAEBD93274D6B520";
    const string Marker040 = "F513F805970CF54502222BDA5474CED3BD4CB26E849EDE03F05E2255429B481B";
    const string Marker041 = "AD6303FE2E3CE1B5A8E5101DBD6E440800C648B8D0A06320E880DE7628E86511";
    const string Marker050 = "0DD5F7D585BC09C96A4B5923CC039121FFE4D838431F3911C3CDD405444EB9B7";
    const string Marker051 = "BD5F25D6D139D2ABA46D15CA1B3D628B2079EA71BC8613FE2854E7AD4FBAB95A";
    const string LegacyManifest = "9BCAEC8F5B8B4CD8BB990B8A5FA280159605EB17E0D84A88DF3BBBD9E40BCA6C";

    static bool CanUpgrade(string existing, string dir)
    {
        string parent = Directory.GetParent(dir).FullName;
        return MatchesRelease(existing,parent,"0.2.0",Marker020) ||
               MatchesRelease(existing,parent,"0.2.1",Marker021) ||
               MatchesRelease(existing,parent,"0.3.0",Marker030) ||
               MatchesRelease(existing,parent,"0.4.0",Marker040) ||
               MatchesRelease(existing,parent,"0.4.1",Marker041) ||
               MatchesRelease(existing,parent,"0.5.0",Marker050) ||
               MatchesRelease(existing,parent,"0.5.1",Marker051);
    }

    static bool MatchesRelease(string existing, string parent, string version, string digest)
    {
        string old = Path.Combine(parent, "Drachenohr-" + version);
        string marker = Path.Combine(old, ".installed-" + version);
        string manifest = Path.Combine(old, "native-host.json");
        if (!String.Equals(existing, manifest, StringComparison.OrdinalIgnoreCase) ||
            !File.Exists(marker) || !File.Exists(manifest)) return false;
        foreach (var path in new[] { old, marker, manifest })
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return false;
        if (new FileInfo(marker).Length != digest.Length || File.ReadAllText(marker) != digest) return false;
        using (var hash = SHA256.Create())
        using (var file = File.OpenRead(manifest))
            return BitConverter.ToString(hash.ComputeHash(file)).Replace("-", "") == LegacyManifest;
    }

    static bool IsOurs(RegistryKey key, string dir, bool upgrade = false)
    {
        if (key == null) return false;
        var existing = key.GetValue("", null, RegistryValueOptions.DoNotExpandEnvironmentNames);
        if (existing == null) return false;
        if (key.GetValueKind("") == RegistryValueKind.String) {
            if (String.Equals(existing as string, Path.Combine(dir, "native-host.json"), StringComparison.OrdinalIgnoreCase))
                return true;
            if (upgrade && CanUpgrade(existing as string, dir)) return false;
        }
        throw new IOException("Chrome 已有其他同名本地程序。已保留原设置，请核对后重试。");
    }

    public static bool Registered(string dir)
    {
        using (var key = Registry.CurrentUser.OpenSubKey(HostKey))
            return IsOurs(key, dir);
    }

    public static void Register(string dir, bool upgrade = false)
    {
        string manifest = Path.Combine(dir, "native-host.json");
        if (!File.Exists(manifest) || !File.Exists(Path.Combine(dir, "Drachenohr.NativeHost.exe")))
            throw new FileNotFoundException("自动连接组件缺失，请检查 Companion 的安装目录。");
        using (var key = Registry.CurrentUser.CreateSubKey(HostKey)) {
            if (!IsOurs(key, dir, upgrade)) key.SetValue("", manifest, RegistryValueKind.String);
        }
    }

    public static void Unregister(string dir)
    {
        using (var key = Registry.CurrentUser.OpenSubKey(HostKey, true)) {
            if (IsOurs(key, dir)) key.DeleteValue("", false);
        }
    }
}
