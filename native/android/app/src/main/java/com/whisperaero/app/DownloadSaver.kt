package com.whisperaero.app

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.widget.Toast
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

data class SavedMediaStream(
    val stream: InputStream,
    val mimeType: String,
)

object DownloadSaver {
    private val pool = Executors.newCachedThreadPool()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    fun saveToDownloads(context: Context, url: String, fileName: String, mimeType: String) {
        val parsed = runCatching { Uri.parse(url) }.getOrNull()
        val scheme = parsed?.scheme?.lowercase().orEmpty()
        val host = parsed?.host?.lowercase().orEmpty()
        val allowed = scheme == "https" && (
            host.endsWith(".supabase.co") ||
                host == "github.com" ||
                host.endsWith(".githubusercontent.com")
            )
        if (!allowed) {
            showToast(context, "Download failed: invalid source")
            return
        }

        val cleanName = fileName
            .replace(Regex("[\\\\/:*?\"<>|]"), "_")
            .trim()
            .ifBlank { "voice-message.webm" }
        val cleanMime = mimeType.trim().ifBlank { "application/octet-stream" }

        pool.execute {
            try {
                val req = Request.Builder().url(url).get().build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        showToast(context, "Download failed (${resp.code})")
                        return@use
                    }
                    val bodyStream = resp.body?.byteStream()
                    if (bodyStream == null) {
                        showToast(context, "Download failed: empty file")
                        return@use
                    }

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val resolver = context.contentResolver
                        val values = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, cleanName)
                            put(MediaStore.Downloads.MIME_TYPE, cleanMime)
                            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                            put(MediaStore.Downloads.IS_PENDING, 1)
                        }
                        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        if (uri == null) {
                            showToast(context, "Could not create file in Downloads")
                            return@use
                        }
                        try {
                            resolver.openOutputStream(uri)?.use { out ->
                                bodyStream.copyTo(out)
                            } ?: throw IllegalStateException("Output stream unavailable")
                            val done = ContentValues().apply {
                                put(MediaStore.Downloads.IS_PENDING, 0)
                            }
                            resolver.update(uri, done, null, null)
                        } catch (e: Exception) {
                            runCatching { resolver.delete(uri, null, null) }
                            throw e
                        }
                    } else {
                        @Suppress("DEPRECATION")
                        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                        if (!dir.exists()) dir.mkdirs()
                        var target = File(dir, cleanName)
                        if (target.exists()) {
                            val dot = cleanName.lastIndexOf('.')
                            val base = if (dot > 0) cleanName.substring(0, dot) else cleanName
                            val ext = if (dot > 0) cleanName.substring(dot) else ""
                            target = File(dir, "${base}_${System.currentTimeMillis()}$ext")
                        }
                        FileOutputStream(target).use { out ->
                            bodyStream.copyTo(out)
                        }
                    }

                    showToast(context, "Saved to Downloads: $cleanName")
                }
            } catch (_: Exception) {
                showToast(context, "Download failed")
            }
        }
    }

    private const val POINTER_PREFS = "whisper_media_pointers"
    private val inflightSaves = ConcurrentHashMap.newKeySet<String>()

    private fun hasValidSavedMedia(context: Context, cleanId: String): Boolean {
        return openSavedMedia(context, cleanId)?.stream?.use { true } ?: false
    }

    fun saveMediaWithPointer(
        context: Context,
        attachmentId: String,
        base64Data: String,
        fileName: String,
        mimeType: String,
    ) {
        val cleanId = attachmentId.trim()
        if (cleanId.isEmpty() || base64Data.isBlank()) return
        if (!inflightSaves.add(cleanId)) return
        val cleanName = fileName
            .replace(Regex("[\\\\/:*?\"<>|]"), "_")
            .trim()
            .ifBlank { "whisper-$cleanId" }
        val cleanMime = mimeType.trim().ifBlank { "application/octet-stream" }

        pool.execute {
            try {
                val appCtx = context.applicationContext
                if (hasValidSavedMedia(appCtx, cleanId)) return@execute

                val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                if (bytes.isEmpty()) return@execute

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val resolver = appCtx.contentResolver
                    val isImage = cleanMime.startsWith("image/")
                    val isVideo = cleanMime.startsWith("video/")
                    val (collection, relPath) = when {
                        isImage -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI to "${Environment.DIRECTORY_PICTURES}/Whisper"
                        isVideo -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI to "${Environment.DIRECTORY_MOVIES}/Whisper"
                        else -> MediaStore.Downloads.EXTERNAL_CONTENT_URI to "${Environment.DIRECTORY_DOWNLOADS}/Whisper"
                    }
                    val values = ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME, cleanName)
                        put(MediaStore.MediaColumns.MIME_TYPE, cleanMime)
                        put(MediaStore.MediaColumns.RELATIVE_PATH, relPath)
                        put(MediaStore.MediaColumns.IS_PENDING, 1)
                    }
                    val uri = resolver.insert(collection, values) ?: return@execute
                    try {
                        resolver.openOutputStream(uri)?.use { out ->
                            out.write(bytes)
                        } ?: throw IllegalStateException("Output stream unavailable")
                        resolver.update(
                            uri,
                            ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) },
                            null,
                            null,
                        )
                        appCtx.getSharedPreferences(POINTER_PREFS, Context.MODE_PRIVATE)
                            .edit()
                            .putString(cleanId, "${uri}|${cleanMime}")
                            .apply()
                    } catch (e: Exception) {
                        runCatching { resolver.delete(uri, null, null) }
                        throw e
                    }
                } else {
                    @Suppress("DEPRECATION")
                    val dir = File(
                        Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES),
                        "Whisper",
                    )
                    if (!dir.exists()) dir.mkdirs()
                    val target = File(dir, "${cleanId.take(8)}_$cleanName")
                    FileOutputStream(target).use { out -> out.write(bytes) }
                    appCtx.getSharedPreferences(POINTER_PREFS, Context.MODE_PRIVATE)
                        .edit()
                        .putString(cleanId, "${Uri.fromFile(target)}|${cleanMime}")
                        .apply()
                }
            } catch (_: Exception) {
            } finally {
                inflightSaves.remove(cleanId)
            }
        }
    }

    fun openSavedMedia(context: Context, attachmentId: String): SavedMediaStream? {
        val cleanId = attachmentId.trim()
        if (cleanId.isEmpty()) return null
        val prefs = context.applicationContext.getSharedPreferences(POINTER_PREFS, Context.MODE_PRIVATE)
        val raw = prefs.getString(cleanId, null) ?: return null
        val sep = raw.lastIndexOf('|')
        val uriStr = if (sep > 0) raw.substring(0, sep) else raw
        val mime = if (sep > 0) raw.substring(sep + 1).ifBlank { "application/octet-stream" } else "application/octet-stream"
        return try {
            val uri = Uri.parse(uriStr)
            val stream = if (uri.scheme == "file") {
                FileInputStream(File(uri.path ?: return null))
            } else {
                context.applicationContext.contentResolver.openInputStream(uri)
            }
            if (stream != null) {
                SavedMediaStream(stream, mime)
            } else {
                prefs.edit().remove(cleanId).apply()
                null
            }
        } catch (_: Exception) {
            prefs.edit().remove(cleanId).apply()
            null
        }
    }

    private fun showToast(context: Context, message: String) {
        mainHandler.post {
            Toast.makeText(context.applicationContext, message, Toast.LENGTH_SHORT).show()
        }
    }
}
