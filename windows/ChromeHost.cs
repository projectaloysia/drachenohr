using System;
using System.IO;
using Microsoft.Win32;

// Only manage this installation's registration. Do not replace another host
// or modify policy, extension installation settings or browser profiles.
internal static class ChromeHost
{
    const string HostKey = @"Software\Google\Chrome\NativeMessagingHosts\org.drachenohr.companion";

    static bool IsOurs(RegistryKey key, string manifest)
    {
        if (key == null) return false;
        var existing = key.GetValue("", null, RegistryValueOptions.DoNotExpandEnvironmentNames);
        if (existing == null) return false;
        if (!String.Equals(existing as string, manifest, StringComparison.OrdinalIgnoreCase))
            throw new IOException("Chrome 已有其他同名本地程序。已保留原设置，请核对后重试。");
        return true;
    }

    public static bool Registered(string dir)
    {
        using (var key = Registry.CurrentUser.OpenSubKey(HostKey))
            return IsOurs(key, Path.Combine(dir, "native-host.json"));
    }

    public static void Register(string dir)
    {
        string manifest = Path.Combine(dir, "native-host.json");
        if (!File.Exists(manifest) || !File.Exists(Path.Combine(dir, "Drachenohr.NativeHost.exe")))
            throw new FileNotFoundException("自动连接组件缺失，请检查 Companion 的安装目录。");
        using (var key = Registry.CurrentUser.CreateSubKey(HostKey)) {
            if (!IsOurs(key, manifest)) key.SetValue("", manifest, RegistryValueKind.String);
        }
    }

    public static void Unregister(string dir)
    {
        using (var key = Registry.CurrentUser.OpenSubKey(HostKey, true)) {
            if (IsOurs(key, Path.Combine(dir, "native-host.json"))) key.DeleteValue("", false);
        }
    }
}
