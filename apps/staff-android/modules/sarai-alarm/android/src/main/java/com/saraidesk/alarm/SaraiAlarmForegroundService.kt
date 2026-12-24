package com.saraidesk.alarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

class SaraiAlarmForegroundService : Service() {
  private var mediaPlayer: MediaPlayer? = null
  private var vibrator: Vibrator? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private val autoStopHandler = Handler(Looper.getMainLooper())
  private val autoStopRunnable = Runnable {
    stopAlarmAndService()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == SaraiAlarmConstants.ACTION_STOP_ALARM) {
      stopAlarmAndService()
      return START_NOT_STICKY
    }

    ensureNotificationChannels(this)

    val logicalChannel = intent?.getStringExtra(SaraiAlarmConstants.EXTRA_CHANNEL)
      ?: SaraiAlarmConstants.LOGICAL_ORDERS_URGENT
    val title = intent?.getStringExtra(SaraiAlarmConstants.EXTRA_TITLE)
      ?: "Incoming Sarai Alert"
    val subtitle = intent?.getStringExtra(SaraiAlarmConstants.EXTRA_SUBTITLE)
      ?: "Tap to open and acknowledge"
    val roomLabel = intent?.getStringExtra(SaraiAlarmConstants.EXTRA_ROOM_LABEL)
      ?: "104"
    val orderId = intent?.getStringExtra(SaraiAlarmConstants.EXTRA_ORDER_ID)
      ?: "spike-test"
    val hotelId = intent?.getStringExtra(SaraiAlarmConstants.EXTRA_HOTEL_ID)?.trim().orEmpty()
    val alertId = intent?.getStringExtra(SaraiAlarmConstants.EXTRA_ALERT_ID)?.trim().orEmpty()

    val channelId = SaraiAlarmConstants.notificationChannelId(logicalChannel)
    val isTripwire = channelId == SaraiAlarmConstants.CHANNEL_OWNER_TRIPWIRE

    isRinging = true
    val payloadMap = mutableMapOf(
      "channel" to (if (isTripwire) SaraiAlarmConstants.LOGICAL_OWNER_TRIPWIRE else SaraiAlarmConstants.LOGICAL_ORDERS_URGENT),
      "title" to title,
      "subtitle" to subtitle,
      "roomLabel" to roomLabel,
      "orderId" to orderId
    )
    if (hotelId.isNotEmpty()) {
      payloadMap["hotelId"] = hotelId
    }
    if (alertId.isNotEmpty()) {
      payloadMap["alertId"] = alertId
    }
    activePayload = payloadMap

    val deepLinkBuilder = Uri.Builder()
      .scheme("saraidesk")
      .authority("incoming-ring")
      .appendQueryParameter("channel", payloadMap["channel"])
      .appendQueryParameter("title", title)
      .appendQueryParameter("subtitle", subtitle)
      .appendQueryParameter("roomLabel", roomLabel)
      .appendQueryParameter("orderId", orderId)
    if (hotelId.isNotEmpty()) {
      deepLinkBuilder.appendQueryParameter("hotelId", hotelId)
    }
    if (alertId.isNotEmpty()) {
      deepLinkBuilder.appendQueryParameter("alertId", alertId)
    }
    val deepLink = deepLinkBuilder.build()

    val fullScreenIntent = Intent(Intent.ACTION_VIEW, deepLink).apply {
      setPackage(packageName)
      addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_SINGLE_TOP or
          Intent.FLAG_ACTIVITY_CLEAR_TOP
      )
    }

    val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val fullScreenPendingIntent = PendingIntent.getActivity(
      this,
      SaraiAlarmConstants.NOTIFICATION_ID,
      fullScreenIntent,
      pendingFlags
    )

    val stopIntent = Intent(this, SaraiAlarmReceiver::class.java).apply {
      action = SaraiAlarmConstants.ACTION_STOP_ALARM
    }
    val stopPendingIntent = PendingIntent.getBroadcast(
      this,
      SaraiAlarmConstants.NOTIFICATION_ID + 1,
      stopIntent,
      pendingFlags
    )

    val smallIconRes = applicationInfo.icon.takeIf { it != 0 }
      ?: android.R.drawable.ic_lock_idle_alarm

    val notification = NotificationCompat.Builder(this, channelId)
      .setSmallIcon(smallIconRes)
      .setContentTitle(title)
      .setContentText("RM $roomLabel · $subtitle")
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setSound(null) // Looping audio is played via MediaPlayer on USAGE_ALARM
      .setContentIntent(fullScreenPendingIntent)
      .setFullScreenIntent(fullScreenPendingIntent, true)
      .addAction(0, "SILENCE", stopPendingIntent)
      .build()

    val serviceType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
    } else {
      0
    }

    ServiceCompat.startForeground(
      this,
      SaraiAlarmConstants.NOTIFICATION_ID,
      notification,
      serviceType
    )

    acquireTimedWakeLock()
    startLoopingAlarmAudio(logicalChannel)
    startAlarmVibration(isTripwire)

    // Hard 60-second safety auto-timeout so unattended devices never drain battery.
    autoStopHandler.removeCallbacks(autoStopRunnable)
    autoStopHandler.postDelayed(autoStopRunnable, SaraiAlarmConstants.MAX_RING_DURATION_MS)

    return START_NOT_STICKY
  }

  private fun acquireTimedWakeLock() {
    releaseWakeLock()
    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
    wakeLock = pm.newWakeLock(
      PowerManager.PARTIAL_WAKE_LOCK,
      "SaraiDesk::AlarmWakeLock"
    ).apply {
      setReferenceCounted(false)
      acquire(SaraiAlarmConstants.MAX_RING_DURATION_MS)
    }
  }

  private fun releaseWakeLock() {
    try {
      wakeLock?.let {
        if (it.isHeld) {
          it.release()
        }
      }
    } catch (_: Throwable) {
      // Ignore already-released WakeLock
    } finally {
      wakeLock = null
    }
  }

  private fun startLoopingAlarmAudio(logicalChannel: String) {
    stopMediaPlayer()

    val soundName = SaraiAlarmConstants.rawSoundName(logicalChannel)
    val rawResId = resources.getIdentifier(soundName, "raw", packageName)
    val soundUri = if (rawResId != 0) {
      Uri.parse("android.resource://$packageName/$rawResId")
    } else {
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
    }

    val audioAttrs = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()

    try {
      mediaPlayer = MediaPlayer().apply {
        setAudioAttributes(audioAttrs)
        setDataSource(this@SaraiAlarmForegroundService, soundUri)
        isLooping = true
        setOnPreparedListener { it.start() }
        setOnErrorListener { _, _, _ ->
          true
        }
        prepareAsync()
      }
    } catch (_: Throwable) {
      stopMediaPlayer()
    }
  }

  private fun stopMediaPlayer() {
    try {
      mediaPlayer?.let {
        if (it.isPlaying) {
          it.stop()
        }
        it.reset()
        it.release()
      }
    } catch (_: Throwable) {
      // Ignore cleanup failures
    } finally {
      mediaPlayer = null
    }
  }

  private fun startAlarmVibration(isTripwire: Boolean) {
    stopVibration()
    val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
      vm.defaultVibrator
    } else {
      @Suppress("DEPRECATION")
      getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
    }

    if (!vib.hasVibrator()) return
    vibrator = vib

    val pattern = if (isTripwire) {
      longArrayOf(0, 450, 150, 450, 150, 650, 350)
    } else {
      longArrayOf(0, 350, 200, 350, 500)
    }

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val effect = VibrationEffect.createWaveform(pattern, 0)
        val attrs = VibrationAttributes.Builder()
          .setUsage(VibrationAttributes.USAGE_ALARM)
          .build()
        vib.vibrate(effect, attrs)
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val effect = VibrationEffect.createWaveform(pattern, 0)
        val audioAttrs = AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_ALARM)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
        @Suppress("DEPRECATION")
        vib.vibrate(effect, audioAttrs)
      } else {
        @Suppress("DEPRECATION")
        vib.vibrate(pattern, 0)
      }
    } catch (_: Throwable) {
      // Ignore vibration failures on devices without permission or actuator
    }
  }

  private fun stopVibration() {
    try {
      vibrator?.cancel()
    } catch (_: Throwable) {
      // Ignore cleanup failures
    } finally {
      vibrator = null
    }
  }

  private fun stopAlarmAndService() {
    autoStopHandler.removeCallbacks(autoStopRunnable)
    stopMediaPlayer()
    stopVibration()
    releaseWakeLock()
    isRinging = false
    activePayload = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    autoStopHandler.removeCallbacks(autoStopRunnable)
    stopMediaPlayer()
    stopVibration()
    releaseWakeLock()
    isRinging = false
    activePayload = null
    super.onDestroy()
  }

  companion object {
    @Volatile
    var isRinging: Boolean = false

    @Volatile
    var activePayload: Map<String, String>? = null

    fun ensureNotificationChannels(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

      val alarmAttrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

      fun buildChannel(id: String, name: String, desc: String, soundName: String) {
        val rawId = context.resources.getIdentifier(soundName, "raw", context.packageName)
        val soundUri = if (rawId != 0) {
          Uri.parse("android.resource://${context.packageName}/$rawId")
        } else {
          RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        }
        val channel = NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH).apply {
          description = desc
          setBypassDnd(true)
          enableVibration(true)
          lockscreenVisibility = Notification.VISIBILITY_PUBLIC
          setSound(soundUri, alarmAttrs)
        }
        nm.createNotificationChannel(channel)
      }

      buildChannel(
        SaraiAlarmConstants.CHANNEL_ORDERS_URGENT,
        "Urgent Room Orders",
        "High-priority looping alarm for live room orders and waiter calls",
        SaraiAlarmConstants.SOUND_ORDERS_URGENT
      )
      buildChannel(
        SaraiAlarmConstants.CHANNEL_OWNER_TRIPWIRE,
        "Owner Tripwire Alerts",
        "Critical anti-pilferage alerts requiring immediate attention",
        SaraiAlarmConstants.SOUND_OWNER_TRIPWIRE
      )
    }
  }
}
