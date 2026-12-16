using System;
using System.IO;
using System.Security.Cryptography;
using Microsoft.Win32;

// Only the installer may migrate the stock registration from 0.2.0. The
// assistant can toggle its own registration but cannot take over another.
internal static class ChromeHost
{
    const string HostKey = @"Software\Google\Chrome\NativeMessagingHosts\org.drachenohr.companion";
    // SHA-256 of the embedded files.zip and native-host.json in the published 0.2.0 installer.
    const string LegacyMarker = "5031408DB32FD162C316848EC2D85873E14F8AFFCDC2BF18D06BB610A2271851";
    const string LegacyManifest = "9BCAEC8F5B8B4CD8BB990B8A5FA280159605EB17E0D84A88DF3BBBD9E40BCA6C";

    static bool CanUpgrade(string existing, string dir)
    {
        string old = Path.Combine(Directory.GetParent(dir).FullName, "Drachenohr-0.2.0");
        string marker = Path.Combine(old, ".installed-0.2.0");
        string manifest = Path.Combine(old, "native-host.json");
        if (!String.Equals(existing, manifest, StringComparison.OrdinalIgnoreCase) ||
            !File.Exists(marker) || !File.Exists(manifest)) return false;
        foreach (var path in new[] { old, marker, manifest })
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return false;
        if (new FileInfo(marker).Length != LegacyMarker.Length || File.ReadAllText(marker) != LegacyMarker) return false;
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
