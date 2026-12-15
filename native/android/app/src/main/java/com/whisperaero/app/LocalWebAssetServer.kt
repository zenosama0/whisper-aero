package com.whisperaero.app

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

object LocalWebAssetServer {
    private const val BASE_ORIGIN = "https://zenosama0.github.io"
    private const val BASE_PREFIX = "/whisper-aero/"
    private val otaChecking = AtomicBoolean(false)

    private fun mimeForPath(path: String): String {
        val clean = path.lowercase()
        return when {
            clean.endsWith(".html") -> "text/html"
            clean.endsWith(".js") || clean.endsWith(".mjs") -> "application/javascript"
            clean.endsWith(".css") -> "text/css"
            clean.endsWith(".json") || clean.endsWith(".webmanifest") -> "application/json"
            clean.endsWith(".svg") -> "image/svg+xml"
            clean.endsWith(".png") -> "image/png"
            clean.endsWith(".jpg") || clean.endsWith(".jpeg") -> "image/jpeg"
            clean.endsWith(".webp") -> "image/webp"
            clean.endsWith(".woff2") -> "font/woff2"
            clean.endsWith(".xml") -> "application/xml"
            clean.endsWith(".txt") -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    private fun compareVersions(a: String, b: String): Int {
        val pa = a.trim().split('.').map { it.toIntOrNull() ?: 0 }
        val pb = b.trim().split('.').map { it.toIntOrNull() ?: 0 }
        val maxLen = maxOf(pa.size, pb.size)
        for (i in 0 until maxLen) {
            val va = pa.getOrElse(i) { 0 }
            val vb = pb.getOrElse(i) { 0 }
            if (va != vb) return va.compareTo(vb)
        }
        return 0
    }

    private fun getBundledVersion(context: Context): String {
        return try {
            context.assets.open("www/version.json").bufferedReader().use {
                JSONObject(it.readText()).optString("version", "")
            }
        } catch (_: Exception) {
            ""
        }
    }

    private fun getOtaDir(context: Context): File = File(context.filesDir, "ota_www")

    private fun getActiveOtaVersion(context: Context): String {
        val vFile = File(getOtaDir(context), ".version")
        return if (vFile.isFile) runCatching { vFile.readText().trim() }.getOrDefault("") else ""
    }

    private fun shouldUseOta(context: Context): Boolean {
        val otaVer = getActiveOtaVersion(context)
        if (otaVer.isEmpty()) return false
        val bundledVer = getBundledVersion(context)
        return bundledVer.isEmpty() || compareVersions(otaVer, bundledVer) >= 0
    }

    private fun openBundledOrOta(context: Context, relPath: String): InputStream? {
        if (relPath.contains("..") || relPath.startsWith("/")) return null
        if (shouldUseOta(context)) {
            val otaFile = File(getOtaDir(context), relPath)
            if (otaFile.isFile) {
                return runCatching { FileInputStream(otaFile) }.getOrNull()
            }
        }
        return runCatching { context.assets.open("www/$relPath") }.getOrNull()
    }

    fun intercept(context: Context, request: WebResourceRequest?, isOnline: Boolean): WebResourceResponse? {
        val req = request ?: return null
        if (!req.method.equals("GET", ignoreCase = true)) return null
        val uri: Uri = req.url ?: return null
        val host = (uri.host ?: "").lowercase()
        val scheme = (uri.scheme ?: "").lowercase()
        if (scheme != "https" || host != "zenosama0.github.io") return null

        val rawPath = uri.path ?: return null
        if (!rawPath.startsWith("/whisper-aero")) return null
        var rel = rawPath.removePrefix(BASE_PREFIX).removePrefix("/whisper-aero").trimStart('/')
        if (rel.isEmpty()) rel = "index.html"

        // Local gallery/saved media pointer bridge
        if (rel.startsWith("__local_media__/")) {
            val attachmentId = rel.removePrefix("__local_media__/").trim()
            if (attachmentId.isEmpty()) return null
            val media = DownloadSaver.openSavedMedia(context, attachmentId) ?: return null
            val headers = mapOf(
                "Cache-Control" to "private, max-age=3600",
                "Access-Control-Allow-Origin" to BASE_ORIGIN,
            )
            return WebResourceResponse(media.mimeType, null, 200, "OK", headers, media.stream)
        }

        // Always let online clients fetch fresh update metadata
        if (isOnline && (rel == "version.json" || rel == "web-manifest.json")) {
            return null
        }

        val stream = openBundledOrOta(context, rel) ?: return null
        val mime = mimeForPath(rel)
        val encoding = if (mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json" || mime == "image/svg+xml") {
            "utf-8"
        } else {
            null
        }
        val headers = mapOf(
            "Cache-Control" to "no-cache",
            "Access-Control-Allow-Origin" to BASE_ORIGIN,
        )
        return WebResourceResponse(mime, encoding, 200, "OK", headers, stream)
    }

    private fun sha256Hex(bytes: ByteArray): String {
        return MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    }

    fun checkAndApplyOtaAsync(
        context: Context,
        http: OkHttpClient,
        installedApkVersion: String,
        onReady: (String) -> Unit,
    ) {
        if (!otaChecking.compareAndSet(false, true)) return
        Thread {
            try {
                val appCtx = context.applicationContext
                val ts = System.currentTimeMillis()
                val verReq = Request.Builder()
                    .url("https://zenosama0.github.io/whisper-aero/version.json?t=$ts")
                    .get()
                    .build()
                val verObj = http.newCall(verReq).execute().use { resp ->
                    if (!resp.isSuccessful) return@Thread
                    JSONObject(resp.body?.string().orEmpty())
                }
                val remoteVer = verObj.optString("version", "").trim()
                if (remoteVer.isEmpty()) return@Thread

                val currentVer = if (shouldUseOta(appCtx)) getActiveOtaVersion(appCtx) else getBundledVersion(appCtx)
                if (currentVer.isNotEmpty() && compareVersions(remoteVer, currentVer) <= 0) return@Thread

                val minNative = verObj.optString("minNativeVersion", "").trim()
                val requiresApk = verObj.optBoolean("requiresApk", false)
                if (requiresApk && minNative.isNotEmpty() && installedApkVersion.isNotEmpty() &&
                    compareVersions(installedApkVersion, minNative) < 0
                ) {
                    return@Thread
                }

                val manReq = Request.Builder()
                    .url("https://zenosama0.github.io/whisper-aero/web-manifest.json?t=$ts")
                    .get()
                    .build()
                val manObj = http.newCall(manReq).execute().use { resp ->
                    if (!resp.isSuccessful) return@Thread
                    JSONObject(resp.body?.string().orEmpty())
                }
                val filesObj = manObj.optJSONObject("files") ?: return@Thread
                val stageDir = File(appCtx.filesDir, "ota_www_stage")
                stageDir.deleteRecursively()
                stageDir.mkdirs()

                val keys = filesObj.keys()
                while (keys.hasNext()) {
                    val rel = keys.next()
                    if (rel.contains("..") || rel.startsWith("/")) continue
                    val meta = filesObj.optJSONObject(rel) ?: continue
                    val expectedHash = meta.optString("sha256", "").lowercase()
                    if (expectedHash.length != 64) continue

                    // Reuse already verified local copy if hash matches
                    var reused = false
                    val existingBytes = runCatching { openBundledOrOta(appCtx, rel)?.use { it.readBytes() } }.getOrNull()
                    if (existingBytes != null && sha256Hex(existingBytes) == expectedHash) {
                        val dest = File(stageDir, rel)
                        dest.parentFile?.mkdirs()
                        dest.writeBytes(existingBytes)
                        reused = true
                    }

                    if (!reused) {
                        val fReq = Request.Builder()
                            .url("https://zenosama0.github.io/whisper-aero/$rel?v=$remoteVer")
                            .get()
                            .build()
                        val bytes = http.newCall(fReq).execute().use { fResp ->
                            if (!fResp.isSuccessful) return@Thread
                            fResp.body?.bytes() ?: return@Thread
                        }
                        if (sha256Hex(bytes) != expectedHash) return@Thread
                        val dest = File(stageDir, rel)
                        dest.parentFile?.mkdirs()
                        dest.writeBytes(bytes)
                    }
                }

                File(stageDir, ".version").writeText(remoteVer)
                val otaDir = getOtaDir(appCtx)
                val backupDir = File(appCtx.filesDir, "ota_www_old")
                backupDir.deleteRecursively()
                if (otaDir.exists()) otaDir.renameTo(backupDir)
                if (stageDir.renameTo(otaDir)) {
                    backupDir.deleteRecursively()
                    onReady(remoteVer)
                } else if (backupDir.exists()) {
                    backupDir.renameTo(otaDir)
                }
            } catch (_: Exception) {
            } finally {
                otaChecking.set(false)
            }
        }.start()
    }
}
