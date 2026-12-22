package com.whisperaero.app

import android.os.ParcelFileDescriptor
import java.util.concurrent.TimeUnit

class ShizukuInstallerService : IShizukuInstaller.Stub() {

    override fun installApk(pfd: ParcelFileDescriptor?, sizeBytes: Long): Int {
        if (pfd == null || sizeBytes <= 0L) return -1
        return try {
            val proc = ProcessBuilder("cmd", "package", "install", "-r", "-S", sizeBytes.toString())
                .redirectErrorStream(true)
                .start()
            ParcelFileDescriptor.AutoCloseInputStream(pfd).use { input ->
                proc.outputStream.use { out ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        out.write(buf, 0, read)
                    }
                    out.flush()
                }
            }
            val output = proc.inputStream.bufferedReader().use { it.readText() }
            val finished = proc.waitFor(90, TimeUnit.SECONDS)
            if (!finished) {
                proc.destroyForcibly()
                return -2
            }
            val exitCode = proc.exitValue()
            if (exitCode == 0 && output.contains("Success", ignoreCase = true)) 0 else (if (exitCode != 0) exitCode else -3)
        } catch (_: Throwable) {
            runCatching { pfd.close() }
            -4
        }
    }

    override fun destroy() {
        System.exit(0)
    }
}
