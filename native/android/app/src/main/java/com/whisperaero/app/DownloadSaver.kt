package com.whisperaero.app

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.widget.Toast
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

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

    private fun showToast(context: Context, message: String) {
        mainHandler.post {
            Toast.makeText(context.applicationContext, message, Toast.LENGTH_SHORT).show()
        }
    }
}
