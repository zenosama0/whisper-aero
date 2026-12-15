using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace WhisperAero;

internal static class LocalWebAssetServer
{
    private const string BasePrefix = "/whisper-aero/";
    private static readonly string AppDataRoot = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "WhisperAero");
    private static readonly string BundledDir = Path.Combine(AppDataRoot, "bundled_www");
    private static readonly string OtaDir = Path.Combine(AppDataRoot, "ota_www");
    private static int _otaStarted;

    public static void EnsureBundledExtracted(string appVersion)
    {
        try
        {
            var marker = Path.Combine(BundledDir, ".version");
            if (File.Exists(marker) && File.ReadAllText(marker).Trim() == appVersion) return;

            using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("www-bundle.zip");
            if (stream == null) return;

            var stage = Path.Combine(AppDataRoot, "bundled_www_stage");
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
            Directory.CreateDirectory(stage);
            using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
            {
                foreach (var entry in archive.Entries)
                {
                    if (string.IsNullOrEmpty(entry.Name)) continue;
                    var destPath = Path.GetFullPath(Path.Combine(stage, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
                    if (!destPath.StartsWith(Path.GetFullPath(stage), StringComparison.OrdinalIgnoreCase)) continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(destPath)!);
                    entry.ExtractToFile(destPath, true);
                }
            }
            File.WriteAllText(Path.Combine(stage, ".version"), appVersion);
            if (Directory.Exists(BundledDir)) Directory.Delete(BundledDir, true);
            Directory.Move(stage, BundledDir);
        }
        catch
        {
        }
    }

    public static void Attach(CoreWebView2 core, string appVersion, Action<string> onOtaReady)
    {
        EnsureBundledExtracted(appVersion);
        core.AddWebResourceRequestedFilter("https://zenosama0.github.io/whisper-aero/*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_, args) =>
        {
            try
            {
                if (!string.Equals(args.Request.Method, "GET", StringComparison.OrdinalIgnoreCase)) return;
                if (!Uri.TryCreate(args.Request.Uri, UriKind.Absolute, out var uri)) return;
                if (!uri.Host.Equals("zenosama0.github.io", StringComparison.OrdinalIgnoreCase)) return;

                var rel = uri.AbsolutePath;
                if (!rel.StartsWith("/whisper-aero", StringComparison.OrdinalIgnoreCase)) return;
                rel = rel.Substring("/whisper-aero".Length).TrimStart('/');
                if (string.IsNullOrEmpty(rel)) rel = "index.html";
                if (rel.Contains("..")) return;

                if (string.Equals(rel, "version.json", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(rel, "web-manifest.json", StringComparison.OrdinalIgnoreCase))
                {
                    return;
                }

                var filePath = ResolveLocalFile(rel);
                if (filePath == null || !File.Exists(filePath)) return;

                var bytes = File.ReadAllBytes(filePath);
                var ms = new MemoryStream(bytes);
                var mime = MimeForPath(rel);
                args.Response = core.Environment.CreateWebResourceResponse(
                    ms,
                    200,
                    "OK",
                    $"Content-Type: {mime}\r\nCache-Control: no-cache\r\nAccess-Control-Allow-Origin: https://zenosama0.github.io");
            }
            catch
            {
            }
        };

        if (Interlocked.CompareExchange(ref _otaStarted, 1, 0) == 0)
        {
            _ = Task.Run(() => CheckAndApplyOtaAsync(appVersion, onOtaReady));
        }
    }

    private static string? ResolveLocalFile(string rel)
    {
        var safeRel = rel.Replace('/', Path.DirectorySeparatorChar);
        if (ShouldUseOta())
        {
            var otaCandidate = Path.Combine(OtaDir, safeRel);
            if (File.Exists(otaCandidate)) return otaCandidate;
        }
        var bundledCandidate = Path.Combine(BundledDir, safeRel);
        return File.Exists(bundledCandidate) ? bundledCandidate : null;
    }

    private static bool ShouldUseOta()
    {
        var otaVer = ReadVersionMarker(OtaDir);
        if (string.IsNullOrEmpty(otaVer)) return false;
        var bundledVer = ReadVersionMarker(BundledDir);
        return string.IsNullOrEmpty(bundledVer) || CompareVersions(otaVer, bundledVer) >= 0;
    }

    private static string ReadVersionMarker(string dir)
    {
        var p = Path.Combine(dir, ".version");
        return File.Exists(p) ? File.ReadAllText(p).Trim() : "";
    }

    private static int CompareVersions(string a, string b)
    {
        var pa = a.Split('.');
        var pb = b.Split('.');
        var len = Math.Max(pa.Length, pb.Length);
        for (var i = 0; i < len; i++)
        {
            var va = i < pa.Length && int.TryParse(pa[i], out var ia) ? ia : 0;
            var vb = i < pb.Length && int.TryParse(pb[i], out var ib) ? ib : 0;
            if (va != vb) return va.CompareTo(vb);
        }
        return 0;
    }

    private static string MimeForPath(string rel)
    {
        var lower = rel.ToLowerInvariant();
        if (lower.EndsWith(".html")) return "text/html; charset=utf-8";
        if (lower.EndsWith(".js") || lower.EndsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (lower.EndsWith(".css")) return "text/css; charset=utf-8";
        if (lower.EndsWith(".json") || lower.EndsWith(".webmanifest")) return "application/json; charset=utf-8";
        if (lower.EndsWith(".svg")) return "image/svg+xml";
        if (lower.EndsWith(".png")) return "image/png";
        if (lower.EndsWith(".jpg") || lower.EndsWith(".jpeg")) return "image/jpeg";
        if (lower.EndsWith(".webp")) return "image/webp";
        if (lower.EndsWith(".woff2")) return "font/woff2";
        if (lower.EndsWith(".xml")) return "application/xml";
        if (lower.EndsWith(".txt")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }

    private static string Sha256Hex(byte[] bytes)
    {
        using var sha = SHA256.Create();
        return Convert.ToHexString(sha.ComputeHash(bytes)).ToLowerInvariant();
    }

    private static async Task CheckAndApplyOtaAsync(string appVersion, Action<string> onOtaReady)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
            var ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var verJson = await http.GetStringAsync($"https://zenosama0.github.io/whisper-aero/version.json?t={ts}");
            using var verDoc = JsonDocument.Parse(verJson);
            var remoteVer = verDoc.RootElement.TryGetProperty("version", out var vp) ? vp.GetString() ?? "" : "";
            if (string.IsNullOrEmpty(remoteVer)) return;

            var activeVer = ShouldUseOta() ? ReadVersionMarker(OtaDir) : ReadVersionMarker(BundledDir);
            if (!string.IsNullOrEmpty(activeVer) && CompareVersions(remoteVer, activeVer) <= 0) return;

            var manJson = await http.GetStringAsync($"https://zenosama0.github.io/whisper-aero/web-manifest.json?t={ts}");
            using var manDoc = JsonDocument.Parse(manJson);
            if (!manDoc.RootElement.TryGetProperty("files", out var filesEl)) return;

            var stage = Path.Combine(AppDataRoot, "ota_www_stage");
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
            Directory.CreateDirectory(stage);

            foreach (var prop in filesEl.EnumerateObject())
            {
                var rel = prop.Name;
                if (rel.Contains("..") || rel.StartsWith('/')) continue;
                var expectedHash = prop.Value.TryGetProperty("sha256", out var hp) ? (hp.GetString() ?? "").ToLowerInvariant() : "";
                if (expectedHash.Length != 64) continue;

                byte[]? bytes = null;
                var localExisting = ResolveLocalFile(rel);
                if (localExisting != null && File.Exists(localExisting))
                {
                    var candidate = await File.ReadAllBytesAsync(localExisting);
                    if (Sha256Hex(candidate) == expectedHash) bytes = candidate;
                }
                if (bytes == null)
                {
                    bytes = await http.GetByteArrayAsync($"https://zenosama0.github.io/whisper-aero/{rel}?v={remoteVer}");
                    if (Sha256Hex(bytes) != expectedHash) return;
                }
                var dest = Path.Combine(stage, rel.Replace('/', Path.DirectorySeparatorChar));
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                await File.WriteAllBytesAsync(dest, bytes);
            }

            await File.WriteAllTextAsync(Path.Combine(stage, ".version"), remoteVer);
            if (Directory.Exists(OtaDir)) Directory.Delete(OtaDir, true);
            Directory.Move(stage, OtaDir);
            onOtaReady(remoteVer);
        }
        catch
        {
        }
    }
}
