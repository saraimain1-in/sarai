package com.saraidesk.alarm

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.WindowManager
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SaraiAlarmModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("SaraiAlarm")

    Function("ensureChannels") {
      SaraiAlarmForegroundService.ensureNotificationChannels(context)
      true
    }

    Function("startAlarm") { payload: Map<String, Any?> ->
      val serviceIntent = Intent(context, SaraiAlarmForegroundService::class.java).apply {
        action = SaraiAlarmConstants.ACTION_START_ALARM
        putExtra(
          SaraiAlarmConstants.EXTRA_CHANNEL,
          payload["channel"]?.toString() ?: SaraiAlarmConstants.LOGICAL_ORDERS_URGENT
        )
        putExtra(
          SaraiAlarmConstants.EXTRA_TITLE,
          payload["title"]?.toString() ?: "Incoming Sarai Alert"
        )
        putExtra(
          SaraiAlarmConstants.EXTRA_SUBTITLE,
          payload["subtitle"]?.toString() ?: "Tap to silence and acknowledge"
        )
        putExtra(
          SaraiAlarmConstants.EXTRA_ROOM_LABEL,
          payload["roomLabel"]?.toString() ?: "104"
        )
        putExtra(
          SaraiAlarmConstants.EXTRA_ORDER_ID,
          payload["orderId"]?.toString() ?: "spike-test"
        )
        val hotelId = payload["hotelId"]?.toString()?.trim().orEmpty()
        if (hotelId.isNotEmpty()) {
          putExtra(SaraiAlarmConstants.EXTRA_HOTEL_ID, hotelId)
        }
        val alertId = payload["alertId"]?.toString()?.trim().orEmpty()
        if (alertId.isNotEmpty()) {
          putExtra(SaraiAlarmConstants.EXTRA_ALERT_ID, alertId)
        }
      }
      ContextCompat.startForegroundService(context, serviceIntent)
      true
    }

    AsyncFunction("getFcmToken") { promise: Promise ->
      try {
        if (FirebaseApp.getApps(context).isEmpty()) {
          promise.resolve(SaraiFirebaseMessagingService.getCachedToken(context))
          return@AsyncFunction
        }

        FirebaseMessaging.getInstance().token
          .addOnCompleteListener { task ->
            if (task.isSuccessful) {
              val token = task.result?.trim()?.takeIf { it.isNotEmpty() }
              if (token != null) {
                try {
                  context.getSharedPreferences(
                    SaraiFirebaseMessagingService.PREFS_NAME,
                    Context.MODE_PRIVATE
                  )
                    .edit()
                    .putString(SaraiFirebaseMessagingService.KEY_LATEST_FCM_TOKEN, token)
                    .apply()
                } catch (_: Throwable) {
                  // Non-fatal cache write error
                }
              }
              promise.resolve(token)
            } else {
              promise.resolve(SaraiFirebaseMessagingService.getCachedToken(context))
            }
          }
      } catch (_: Throwable) {
        promise.resolve(null)
      }
    }

    Function("stopAlarm") {
      val stopIntent = Intent(context, SaraiAlarmForegroundService::class.java).apply {
        action = SaraiAlarmConstants.ACTION_STOP_ALARM
      }
      context.stopService(stopIntent)
      true
    }

    Function("isAlarmRinging") {
      SaraiAlarmForegroundService.isRinging
    }

    Function("getActiveAlarmPayload") {
      SaraiAlarmForegroundService.activePayload
    }

    Function("scheduleTestAlarm") { delaySeconds: Int, payload: Map<String, Any?> ->
      SaraiAlarmForegroundService.ensureNotificationChannels(context)
      val clampedSeconds = delaySeconds.coerceIn(3, 120)
      val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

      val broadcastIntent = Intent(context, SaraiAlarmReceiver::class.java).apply {
        action = SaraiAlarmConstants.ACTION_TRIGGER_SCHEDULED_ALARM
        putExtra(
          SaraiAlarmConstants.EXTRA_CHANNEL,
          payload["channel"]?.toString() ?: SaraiAlarmConstants.LOGICAL_ORDERS_URGENT
        )
        putExtra(
          SaraiAlarmConstants.EXTRA_TITLE,
          payload["title"]?.toString() ?: "Lock-Screen Wake Test"
        )
        putExtra(
          SaraiAlarmConstants.EXTRA_SUBTITLE,
          payload["subtitle"]?.toString() ?: "Scheduled hardware alarm fired"
        )
        putExtra(
          SaraiAlarmConstants.EXTRA_ROOM_LABEL,
          payload["roomLabel"]?.toString() ?: "104"
        )
        putExtra(
          SaraiAlarmConstants.EXTRA_ORDER_ID,
          payload["orderId"]?.toString() ?: "lock-test"
        )
      }

      val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      val triggerPending = PendingIntent.getBroadcast(
        context,
        SaraiAlarmConstants.SCHEDULED_REQUEST_CODE,
        broadcastIntent,
        pendingFlags
      )

      val triggerWallMs = System.currentTimeMillis() + (clampedSeconds * 1000L)
      val showIntent = Intent(Intent.ACTION_VIEW, Uri.parse("saraidesk://")).apply {
        setPackage(context.packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      val showPending = PendingIntent.getActivity(
        context,
        SaraiAlarmConstants.SCHEDULED_REQUEST_CODE + 1,
        showIntent,
        pendingFlags
      )

      val mode = try {
        val clockInfo = AlarmManager.AlarmClockInfo(triggerWallMs, showPending)
        alarmManager.setAlarmClock(clockInfo, triggerPending)
        "alarm_clock"
      } catch (_: SecurityException) {
        val elapsedTrigger = SystemClock.elapsedRealtime() + (clampedSeconds * 1000L)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          alarmManager.setAndAllowWhileIdle(
            AlarmManager.ELAPSED_REALTIME_WAKEUP,
            elapsedTrigger,
            triggerPending
          )
        } else {
          alarmManager.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, elapsedTrigger, triggerPending)
        }
        "allow_while_idle_fallback"
      }

      mapOf(
        "scheduled" to true,
        "mode" to mode,
        "delaySeconds" to clampedSeconds,
        "triggerAtMs" to triggerWallMs
      )
    }

    Function("cancelScheduledTestAlarm") {
      val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      val broadcastIntent = Intent(context, SaraiAlarmReceiver::class.java).apply {
        action = SaraiAlarmConstants.ACTION_TRIGGER_SCHEDULED_ALARM
      }
      val pending = PendingIntent.getBroadcast(
        context,
        SaraiAlarmConstants.SCHEDULED_REQUEST_CODE,
        broadcastIntent,
        PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
      )
      if (pending != null) {
        alarmManager.cancel(pending)
        pending.cancel()
      }
      true
    }

    Function("getReadinessStatus") {
      SaraiAlarmForegroundService.ensureNotificationChannels(context)
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager

      val postNotificationsGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        ContextCompat.checkSelfPermission(
          context,
          Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
      } else {
        true
      }

      val notificationsEnabled = NotificationManagerCompat.from(context).areNotificationsEnabled()

      var urgentChannelBlocked = false
      var urgentChannelCanBypassDnd = false
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val ch = nm.getNotificationChannel(SaraiAlarmConstants.CHANNEL_ORDERS_URGENT)
        if (ch != null) {
          urgentChannelBlocked = ch.importance == NotificationManager.IMPORTANCE_NONE
          urgentChannelCanBypassDnd = ch.canBypassDnd()
        }
      }

      val isIgnoringBattery = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        pm.isIgnoringBatteryOptimizations(context.packageName)
      } else {
        true
      }

      val canFullScreen = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        nm.canUseFullScreenIntent()
      } else {
        true
      }

      val canInstallUnknown = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.packageManager.canRequestPackageInstalls()
      } else {
        true
      }

      mapOf(
        "sdkInt" to Build.VERSION.SDK_INT,
        "manufacturer" to (Build.MANUFACTURER ?: "unknown"),
        "brand" to (Build.BRAND ?: "unknown"),
        "postNotificationsGranted" to postNotificationsGranted,
        "notificationsEnabled" to notificationsEnabled,
        "urgentChannelBlocked" to urgentChannelBlocked,
        "urgentChannelCanBypassDnd" to urgentChannelCanBypassDnd,
        "isIgnoringBatteryOptimizations" to isIgnoringBattery,
        "canUseFullScreenIntent" to canFullScreen,
        "canRequestPackageInstalls" to canInstallUnknown
      )
    }

    Function("openFullScreenIntentSettings") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
          data = Uri.parse("package:${context.packageName}")
        }
        if (startActivitySafe(intent)) return@Function true
      }
      openAppDetailsSettings()
    }

    Function("openBatteryOptimizationSettings") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
          data = Uri.parse("package:${context.packageName}")
        }
        if (startActivitySafe(direct)) return@Function true

        val listIntent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        if (startActivitySafe(listIntent)) return@Function true
      }
      openAppDetailsSettings()
    }

    Function("openChannelSettings") { channelId: String ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
          putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
          putExtra(Settings.EXTRA_CHANNEL_ID, channelId)
        }
        if (startActivitySafe(intent)) return@Function true

        val appNotif = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
          putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        }
        if (startActivitySafe(appNotif)) return@Function true
      }
      openAppDetailsSettings()
    }

    Function("openUnknownSourcesSettings") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
          data = Uri.parse("package:${context.packageName}")
        }
        if (startActivitySafe(intent)) return@Function true
      }
      openAppDetailsSettings()
    }

    Function("openOemAutostartSettings") { candidates: List<Map<String, String>> ->
      for (candidate in candidates) {
        val pkg = candidate["packageName"] ?: continue
        val cls = candidate["className"] ?: continue
        val intent = Intent().apply {
          component = ComponentName(pkg, cls)
        }
        if (startActivitySafe(intent)) {
          return@Function mapOf(
            "opened" to true,
            "fallback" to false,
            "target" to "$pkg/$cls"
          )
        }
      }
      val fallbackOk = openAppDetailsSettings()
      mapOf(
        "opened" to fallbackOk,
        "fallback" to true,
        "target" to Settings.ACTION_APPLICATION_DETAILS_SETTINGS
      )
    }

    Function("setShowWhenLocked") { enabled: Boolean ->
      val activity = appContext.currentActivity ?: return@Function false
      activity.runOnUiThread {
        try {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            activity.setShowWhenLocked(enabled)
            activity.setTurnScreenOn(enabled)
          } else {
            @Suppress("DEPRECATION")
            val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
              WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
              WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
            if (enabled) activity.window.addFlags(flags) else activity.window.clearFlags(flags)
          }

          if (enabled) {
            activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
          } else {
            activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
          }
        } catch (_: Throwable) {
          // Safe no-op if window is detached
        }
      }
      true
    }
  }

  private fun startActivitySafe(intent: Intent): Boolean {
    return try {
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
      true
    } catch (_: ActivityNotFoundException) {
      false
    } catch (_: SecurityException) {
      false
    } catch (_: Throwable) {
      false
    }
  }

  private fun openAppDetailsSettings(): Boolean {
    val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
      data = Uri.parse("package:${context.packageName}")
    }
    return startActivitySafe(details)
  }
}
