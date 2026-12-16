// Native Messaging endpoint. Chrome owns the process for the lifetime of one
// explicitly shared capture. No audio, key, log, or address file is persisted.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal static class NativeHost
{
    const string Origin = "chrome-extension://dmmeobmmkhkmmjmjknooaomabkdlhjio/";
    // Keep in sync with extension/duration.js. Chrome sends WAV data to the
    // host. Only short ready/latest messages travel in the other direction.
    const int BytesPerSecond = 16000 * 2;
    const int Limit = ((44 + 300 * BytesPerSecond + 2) / 3) * 4 + 8192;
    const int MaxReaders = 4;
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly Stream Output = Console.OpenStandardOutput();
    static readonly ConcurrentDictionary<string,TaskCompletionSource<byte[]>> Pending =
        new ConcurrentDictionary<string,TaskCompletionSource<byte[]>>();
    static readonly SemaphoreSlim Slots = new SemaphoreSlim(MaxReaders);
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer {
        MaxJsonLength = Limit, RecursionLimit = 6
    };

    // The profile hash selects a per-user namespace. The pipe ACL, not its
    // name, restricts access. Use the same profile convention as src/native.js.
    static string Endpoint()
    {
        string profile = Environment.GetEnvironmentVariable("USERPROFILE");
        if (String.IsNullOrEmpty(profile)) throw new IOException();
        using (var sha = SHA256.Create())
            return "Drachenohr-v2-" + BitConverter.ToString(sha.ComputeHash(Utf8.GetBytes(profile))).Replace("-", "");
    }

    static NamedPipeServerStream Listen(string name, int instances)
    {
        var security = new PipeSecurity();
        security.SetAccessRuleProtection(true, false);
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null),
            PipeAccessRights.FullControl, AccessControlType.Deny));
        security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,
            PipeAccessRights.FullControl, AccessControlType.Allow));
        return new NamedPipeServerStream(name, PipeDirection.InOut, instances, PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous, 256, 65536, security);
    }

    // Chrome envelopes are uint32 LE followed by UTF-8 JSON. Keep stdout binary.
    static void Send(string json)
    {
        byte[] bytes = Utf8.GetBytes(json);
        lock (Output) {
            Output.Write(BitConverter.GetBytes(bytes.Length), 0, 4);
            Output.Write(bytes, 0, bytes.Length);
            Output.Flush();
        }
    }

    static async Task Serve(NamedPipeServerStream pipe)
    {
        using (pipe) {
            // Bound the lifetime even if a reader connects and never sends,
            // or stops draining the pipe while receiving the WAV.
            using (var deadline = new Timer(_ => pipe.Dispose(), null, 25000, Timeout.Infinite)) {
                string id = Guid.NewGuid().ToString("N");
                try {
                    var request = new byte[12];
                    for (int n = 0; n < request.Length;) {
                        int count = await pipe.ReadAsync(request, n, request.Length - n);
                        if (count == 0) return;
                        n += count;
                    }
                    if (Encoding.ASCII.GetString(request) != "hear_latest\n") return;
                    var reply = new TaskCompletionSource<byte[]>(TaskCreationOptions.RunContinuationsAsynchronously);
                    if (!Pending.TryAdd(id, reply)) return;
                    Send("{\"type\":\"latest\",\"id\":\"" + id + "\"}");
                    if (await Task.WhenAny(reply.Task, Task.Delay(20000)) != reply.Task) return;
                    byte[] bytes = await reply.Task;
                    await pipe.WriteAsync(BitConverter.GetBytes(bytes.Length), 0, 4);
                    await pipe.WriteAsync(bytes, 0, bytes.Length);
                } catch (IOException) {
                    // Reader disconnected or Chrome revoked the connection.
                } catch (ObjectDisposedException) {
                } catch (OperationCanceledException) {
                } finally {
                    TaskCompletionSource<byte[]> ignored;
                    Pending.TryRemove(id, out ignored);
                    Slots.Release();
                }
            }
        }
    }

    static async Task Accept(string endpoint, NamedPipeServerStream next)
    {
        try {
            while (true) {
                await Slots.WaitAsync();
                await next.WaitForConnectionAsync();
                var connected = next;
                next = Listen(endpoint, MaxReaders + 1);
                // Keep the accept loop independent of individual MCP clients.
                StartReader(connected);
            }
        } catch (Exception) {
            Environment.Exit(2);
        }
    }

    static async void StartReader(NamedPipeServerStream pipe)
    {
        try { await Serve(pipe); }
        catch (Exception) { Environment.Exit(2); }
    }

    static long Integer(Dictionary<string,object> range, string key)
    {
        object value;
        if (!range.TryGetValue(key, out value)) return -1;
        if (value is int) return (int)value;
        if (value is long) return (long)value;
        return -1;
    }

    static bool ValidClip(Dictionary<string,object> msg)
    {
        object raw, timing;
        if (msg.Count != 3 || !msg.TryGetValue("data", out raw) || !(raw is string) ||
            !msg.TryGetValue("range", out timing)) return false;
        var range = timing as Dictionary<string,object>;
        if (range == null) return false;
        long duration = Integer(range, "durationMs");
        switch (duration) {
            case 5000: case 15000: case 30000: case 60000:
            case 120000: case 180000: case 300000: break;
            default: return false;
        }
        long start = Integer(range, "startMs"), end = Integer(range, "endMs");
        if (start < 0 || end > 9007199254740991L || end - start != duration ||
            Integer(range, "segment") < 1) return false;
        string data = (string)raw;
        int pcmBytes = ((int)duration / 1000) * BytesPerSecond;
        if (data.Length != ((44 + pcmBytes + 2) / 3) * 4) return false;
        // Inspect only the prefix here. The MCP server checks the full payload
        // for canonical base64 and verifies the entire fixed-format WAV header.
        byte[] h = Convert.FromBase64String(data.Substring(0, 60));
        return h.Length == 45 && Encoding.ASCII.GetString(h, 0, 4) == "RIFF" &&
            BitConverter.ToInt32(h, 4) == pcmBytes + 36 && Encoding.ASCII.GetString(h, 8, 8) == "WAVEfmt " &&
            BitConverter.ToInt32(h, 16) == 16 && BitConverter.ToInt16(h, 20) == 1 &&
            BitConverter.ToInt16(h, 22) == 1 && BitConverter.ToInt32(h, 24) == 16000 &&
            BitConverter.ToInt32(h, 28) == BytesPerSecond && BitConverter.ToInt16(h, 32) == 2 &&
            BitConverter.ToInt16(h, 34) == 16 && Encoding.ASCII.GetString(h, 36, 4) == "data" &&
            BitConverter.ToInt32(h, 40) == pcmBytes;
    }

    static int Run()
    {
        string endpoint = Endpoint();
        // One browser profile may own a share at a time. A second profile
        // must never silently replace a stream that MCP clients already use.
        using (var owner = Listen(endpoint + "-owner", 1))
        using (var reader = new BinaryReader(Console.OpenStandardInput(), Utf8)) {
            var listener = Accept(endpoint, Listen(endpoint, MaxReaders + 1));
            Send("{\"type\":\"ready\"}");
            while (!listener.IsCompleted) {
                int length;
                try { length = reader.ReadInt32(); }
                catch (EndOfStreamException) { return 0; }
                if (length <= 0 || length > Limit) return 3;
                byte[] bytes = reader.ReadBytes(length);
                if (bytes.Length != length) return 3;
                var msg = Json.Deserialize<Dictionary<string,object>>(Utf8.GetString(bytes));
                object key;
                if (msg == null || !msg.TryGetValue("id", out key) || !(key is string)) return 3;
                TaskCompletionSource<byte[]> reply;
                if (!Pending.TryGetValue((string)key, out reply)) continue; // Expired request.
                bool error = msg.Count == 2 && msg.ContainsKey("error") && msg["error"] is string &&
                    ((string)msg["error"]).Length <= 200;
                if (!error && !ValidClip(msg)) return 3;
                reply.TrySetResult(bytes);
            }
        }
        return 2;
    }

    static int Main(string[] args)
    {
        if (args.Length == 0 || args[0] != Origin) return 1;
        try { return Run(); }
        catch (Exception) { return 2; } // No stdio diagnostics or exception payloads.
    }
}
