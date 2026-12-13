package com.whisperaero.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

class StreakReminderReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        val pendingResult = goAsync()
        Thread {
            try {
                runCheckAsync(context.applicationContext, forceTest = false)
            } finally {
                scheduleNext11Pm(context.applicationContext)
                pendingResult.finish()
            }
        }.start()
    }

    companion object {
        private const val REQUEST_CODE_11PM = 7911
        private const val PREFS_REMINDER = "whisper_streak_reminder_prefs"
        private const val KEY_LAST_REMINDED_DAY = "last_reminded_day"

        private val http = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build()

        fun scheduleNext11Pm(context: Context) {
            if (!SessionStore.hasSession(context)) return
            val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val cal = Calendar.getInstance().apply {
                set(Calendar.HOUR_OF_DAY, 23)
                set(Calendar.MINUTE, 0)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
                if (timeInMillis <= System.currentTimeMillis() + 60_000L) {
                    add(Calendar.DAY_OF_YEAR, 1)
                }
            }
            val intent = Intent(context, StreakReminderReceiver::class.java)
            val pi = PendingIntent.getBroadcast(
                context,
                REQUEST_CODE_11PM,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            runCatching {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.timeInMillis, pi)
            }
        }

        fun runCheckAsync(context: Context, forceTest: Boolean = false) {
            val todayKey = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
            val prefs = context.getSharedPreferences(PREFS_REMINDER, Context.MODE_PRIVATE)
            if (!forceTest && prefs.getString(KEY_LAST_REMINDED_DAY, "") == todayKey) {
                return
            }

            val cachedUnlit = SessionStore.getUnlitStreakChats(context, todayKey).toMutableList()
            val session = SessionStore.refreshAccessTokenIfNeeded(context, http)

            if (session != null && cachedUnlit.isNotEmpty()) {
                try {
                    val tzOffsetMinutes = TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60000
                    val convIds = JSONArray().apply {
                        cachedUnlit.forEach { put(it.first) }
                    }
                    val body = JSONObject()
                        .put("conv_ids", convIds)
                        .put("tz_offset_minutes", tzOffsetMinutes)
                        .toString()
                    val req = Request.Builder()
                        .url("${session.supabaseUrl}/rest/v1/rpc/get_conversation_streak_days")
                        .addHeader("apikey", session.anonKey)
                        .addHeader("Authorization", "Bearer ${session.accessToken}")
                        .addHeader("Content-Type", "application/json")
                        .post(body.toRequestBody("application/json".toMediaType()))
                        .build()

                    http.newCall(req).execute().use { resp ->
                        if (resp.isSuccessful) {
                            val arr = JSONArray(resp.body?.string() ?: "[]")
                            val litOnServerToday = HashSet<String>()
                            for (i in 0 until arr.length()) {
                                val row = arr.optJSONObject(i) ?: continue
                                if (row.optString("day_key") == todayKey && row.optInt("mask", 0) > 0) {
                                    litOnServerToday.add(row.optString("conversation_id"))
                                }
                            }
                            cachedUnlit.removeAll { litOnServerToday.contains(it.first) }
                        }
                    }
                } catch (_: Exception) {
                }
            }

            if (cachedUnlit.isNotEmpty()) {
                if (!forceTest) {
                    prefs.edit().putString(KEY_LAST_REMINDED_DAY, todayKey).apply()
                }
                NotificationHelper.showColdStreakReminder(context, cachedUnlit)
            } else if (forceTest) {
                NotificationHelper.showNativeToast(context, "All active streaks are already lit tonight")
                NotificationHelper.showColdStreakReminder(
                    context,
                    listOf(Triple("", "Sample Streak", 5)),
                )
            }
        }
    }
}
