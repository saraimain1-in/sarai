package com.saraidesk.alarm

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Receives HIGH-priority data-only FCM V1 messages even when Sarai Desk is
 * swiped away / killed or the Android device is locked in Doze mode.
 */
class SaraiFirebaseMessagingService : FirebaseMessagingService() {

  override fun onNewToken(token: String) {
    super.onNewToken(token)
    val trimmed = token.trim()
    if (trimmed.isEmpty()) return
    try {
      getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_LATEST_FCM_TOKEN, trimmed)
        .apply()
    } catch (_: Throwable) {
      // Ignore SharedPreferences failures on restricted storage states
    }
  }

  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    super.onMessageReceived(remoteMessage)
    val data = remoteMessage.data
    if (data.isEmpty()) return

    val channel = data["channel"]?.trim().takeUnless { it.isNullOrEmpty() }
      ?: SaraiAlarmConstants.LOGICAL_ORDERS_URGENT
    val title = data["title"]?.trim().takeUnless { it.isNullOrEmpty() }
      ?: "Incoming Sarai Alert"
    val subtitle = data["subtitle"]?.trim().takeUnless { it.isNullOrEmpty() }
      ?: "Tap to open and acknowledge"
    val roomLabel = data["roomLabel"]?.trim().takeUnless { it.isNullOrEmpty() }
      ?: "—"
    val orderId = data["orderId"]?.trim().orEmpty()
    val hotelId = data["hotelId"]?.trim().orEmpty()
    val alertId = data["alertId"]?.trim().orEmpty()

    val serviceIntent = Intent(this, SaraiAlarmForegroundService::class.java).apply {
      action = SaraiAlarmConstants.ACTION_START_ALARM
      putExtra(SaraiAlarmConstants.EXTRA_CHANNEL, channel)
      putExtra(SaraiAlarmConstants.EXTRA_TITLE, title)
      putExtra(SaraiAlarmConstants.EXTRA_SUBTITLE, subtitle)
      putExtra(SaraiAlarmConstants.EXTRA_ROOM_LABEL, roomLabel)
      putExtra(SaraiAlarmConstants.EXTRA_ORDER_ID, if (orderId.isNotEmpty()) orderId else "fcm-push")
      if (hotelId.isNotEmpty()) {
        putExtra(SaraiAlarmConstants.EXTRA_HOTEL_ID, hotelId)
      }
      if (alertId.isNotEmpty()) {
        putExtra(SaraiAlarmConstants.EXTRA_ALERT_ID, alertId)
      }
    }

    try {
      ContextCompat.startForegroundService(this, serviceIntent)
    } catch (_: Throwable) {
      // Prevent FCM background service crash if OS denies foreground start under extreme battery limits
    }
  }

  companion object {
    const val PREFS_NAME = "sarai_fcm_prefs"
    const val KEY_LATEST_FCM_TOKEN = "latest_fcm_token"

    fun getCachedToken(context: Context): String? {
      return try {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          .getString(KEY_LATEST_FCM_TOKEN, null)
          ?.trim()
          ?.takeIf { it.isNotEmpty() }
      } catch (_: Throwable) {
        null
      }
    }
  }
}
