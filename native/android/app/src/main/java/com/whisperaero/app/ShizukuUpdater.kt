package com.whisperaero.app

import android.content.ComponentName
import android.content.Context
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.Build
import android.os.IBinder
import android.os.ParcelFileDescriptor
import org.json.JSONObject
import rikka.shizuku.Shizuku
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

object ShizukuUpdater {
    private const val PREFS = "whisper_native_session"
    private const val KEY_SHIZUKU_ENABLED = "shizuku_update_enabled"
    private const val SHIZUKU_PKG = "moe.shizuku.privileged.api"
    const val REQ_SHIZUKU_PERM = 7401

    fun isInstalled(context: Context): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(SHIZUKU_PKG, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(SHIZUKU_PKG, 0)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    fun isRunning(): Boolean = runCatching { Shizuku.pingBinder() }.getOrDefault(false)

    fun isGranted(): Boolean {
        if (!isRunning()) return false
        return runCatching {
            !Shizuku.isPreV11() && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED
        }.getOrDefault(false)
    }

    fun isEnabled(context: Context): Boolean {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_SHIZUKU_ENABLED, false)
    }

    fun setEnabled(context: Context, enabled: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_SHIZUKU_ENABLED, enabled)
            .apply()
    }

    fun canSilentInstall(context: Context): Boolean {
        return isEnabled(context) && isInstalled(context) && isGranted()
    }

    fun getStatusJson(context: Context): String {
        return JSONObject()
            .put("installed", isInstalled(context))
            .put("running", isRunning())
            .put("granted", isGranted())
            .put("enabled", isEnabled(context))
            .toString()
    }

    fun requestPermission(requestCode: Int = REQ_SHIZUKU_PERM): Boolean {
        if (!isRunning()) return false
        return runCatching {
            if (Shizuku.isPreV11()) return false
            if (Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED) return true
            Shizuku.requestPermission(requestCode)
            true
        }.getOrDefault(false)
    }

    fun installApkSilently(context: Context, apkFile: File): Boolean {
        if (!canSilentInstall(context) || !apkFile.exists() || apkFile.length() <= 0L) return false
        val appCtx = context.applicationContext
        val args = Shizuku.UserServiceArgs(
            ComponentName(appCtx.packageName, ShizukuInstallerService::class.java.name),
        )
            .daemon(false)
            .processNameSuffix("shizuku_installer")
            .debuggable(false)
            .version(1)

        val latch = CountDownLatch(1)
        var binderService: IShizukuInstaller? = null
        val conn = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
                binderService = IShizukuInstaller.Stub.asInterface(service)
                latch.countDown()
            }

            override fun onServiceDisconnected(name: ComponentName?) {
                binderService = null
            }
        }

        return try {
            Shizuku.bindUserService(args, conn)
            val bound = latch.await(15, TimeUnit.SECONDS)
            val svc = binderService
            if (!bound || svc == null) return false
            val pfd = ParcelFileDescriptor.open(apkFile, ParcelFileDescriptor.MODE_READ_ONLY)
            val code = pfd.use { svc.installApk(it, apkFile.length()) }
            code == 0
        } catch (_: Throwable) {
            false
        } finally {
            runCatching { Shizuku.unbindUserService(args, conn, true) }
        }
    }
}
