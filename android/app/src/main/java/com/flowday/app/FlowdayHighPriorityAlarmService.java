package com.flowday.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

/** Keeps a high-priority reminder ringing with a lock-screen/shade Stop action for at most five minutes. */
public final class FlowdayHighPriorityAlarmService extends Service {
    static final String ACTION_START = "com.flowday.app.action.START_HIGH_PRIORITY_ALERT";
    static final String ACTION_STOP = "com.flowday.app.action.STOP_HIGH_PRIORITY_ALERT";

    private static final String TAG = "FlowDayTaskReminder";
    private static final String PREFS_NAME = "flowday_background_notifications";
    private static final String KEY_ACTIVE_ID = "active_high_alert_id";
    private static final String KEY_ACTIVE_EVENT_ID = "active_high_alert_event_id";
    private static final String KEY_ACTIVE_TASK_ID = "active_high_alert_task_id";
    private static final String KEY_ACTIVE_DEADLINE = "active_high_alert_deadline";
    private static final String KEY_LAST_STOPPED_EVENT_ID = "last_stopped_high_alert_event_id";
    private static final String KEY_ACTIVE_WAKE = "active_high_alert_wake";
    private static final String KEY_ACTIVE_TEST_ONLY = "active_high_alert_test_only";
    private static final String KEY_ACTIVE_TITLE = "active_high_alert_title";
    private static final String KEY_ACTIVE_BODY = "active_high_alert_body";
    private static final String KEY_ACTIVE_CHANNEL = "active_high_alert_channel";
    private static final String KEY_ACTIVE_TASK_DATE = "active_high_alert_task_date";
    private static final String KEY_ACTIVE_SCHEDULED_TIME = "active_high_alert_scheduled_time";
    private static final long MAX_RING_DURATION_MS = 5L * 60L * 1000L;
    private static final long[] VIBRATION_PATTERN = { 0L, 700L, 350L, 700L, 900L };

    private final Handler handler = new Handler(Looper.getMainLooper());
    private MediaPlayer mediaPlayer;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private Vibrator vibrator;
    private PowerManager.WakeLock wakeLock;
    private int alertId = -1;
    private String eventId = "";
    private String taskId = "";
    private String taskDate = "";
    private String scheduledTime = "";
    private String title = "FlowDay reminder";
    private String body = "High-priority reminder";
    private String channelId = "flowday_high_sound_vibrate_v1";
    private long dueAt;
    private long deadlineAt;
    private boolean wakeReminder;
    private boolean testOnly;
    private boolean stopping;
    private Runnable timeoutRunnable;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        if (!stopping && alertId > 0) stopCurrentAlert(false, false);
        super.onDestroy();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            Intent restored = restoreIntent();
            if (restored == null) {
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            intent = restored;
        }
        if (ACTION_STOP.equals(intent.getAction())) {
            stop(this, intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_EVENT_ID));
            return START_NOT_STICKY;
        }
        if (!ACTION_START.equals(intent.getAction())) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        startAlert(intent, startId);
        return START_STICKY;
    }

    static boolean start(Context context, Intent reminderIntent) {
        if (context == null || reminderIntent == null) return false;
        Intent serviceIntent = new Intent(context, FlowdayHighPriorityAlarmService.class);
        serviceIntent.setAction(ACTION_START);
        serviceIntent.putExtras(reminderIntent);
        serviceIntent.setAction(ACTION_START);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(serviceIntent);
            else context.startService(serviceIntent);
            return true;
        } catch (Exception exception) {
            Log.e(TAG, "Could not start the high-priority foreground alarm service", exception);
            return false;
        }
    }

    static boolean start(Context context, int id, String eventId, String type, String taskId,
                         String taskDate, String scheduledTime, String title, String body,
                         String channelId, long dueAt, boolean testOnly) {
        Intent reminder = new Intent();
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_NOTIFICATION_ID, id);
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_EVENT_ID, eventId);
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_REMINDER_TYPE, "wake".equals(type) ? "wake" : "task");
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_TASK_ID, taskId);
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_TASK_DATE, taskDate);
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_SCHEDULED_TIME, scheduledTime);
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_TITLE, title);
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_BODY, body);
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_PRIORITY, "high");
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_CHANNEL_ID, channelId);
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_DUE_AT, dueAt);
        reminder.putExtra(FlowdayTaskReminderScheduler.EXTRA_TEST_ONLY, testOnly);
        return start(context, reminder);
    }

    static boolean stop(Context context, String expectedEventId) {
        if (context == null) return false;
        SharedPreferences preferences = preferences(context);
        String activeEventId = preferences.getString(KEY_ACTIVE_EVENT_ID, "");
        if (expectedEventId != null && !expectedEventId.trim().isEmpty()
            && !activeEventId.isEmpty() && !expectedEventId.equals(activeEventId)) return false;
        if (activeEventId.isEmpty() && expectedEventId != null && !expectedEventId.trim().isEmpty()) {
            preferences.edit().putString(KEY_LAST_STOPPED_EVENT_ID, expectedEventId).commit();
        }

        Intent serviceIntent = new Intent(context, FlowdayHighPriorityAlarmService.class);
        boolean stopped = context.stopService(serviceIntent);
        if (!stopped && !activeEventId.isEmpty()) {
            int id = preferences.getInt(KEY_ACTIVE_ID, -1);
            cancelTimeout(context, id, activeEventId);
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && id > 0) manager.cancel(id);
            clearActive(preferences, activeEventId);
        }
        return stopped;
    }

    static JSONObject getDiagnostics(Context context) throws JSONException {
        SharedPreferences preferences = preferences(context);
        int id = preferences.getInt(KEY_ACTIVE_ID, -1);
        String eventId = preferences.getString(KEY_ACTIVE_EVENT_ID, "");
        long deadline = preferences.getLong(KEY_ACTIVE_DEADLINE, 0L);
        boolean active = id > 0 && !eventId.isEmpty() && deadline > System.currentTimeMillis();
        return new JSONObject()
            .put("active", active)
            .put("eventId", active ? eventId : "")
            .put("taskId", active ? preferences.getString(KEY_ACTIVE_TASK_ID, "") : "")
            .put("deadlineAt", active ? deadline : 0L)
            .put("lastStoppedEventId", preferences.getString(KEY_LAST_STOPPED_EVENT_ID, ""));
    }

    private void startAlert(Intent intent, int startId) {
        int incomingId = intent.getIntExtra(FlowdayTaskReminderScheduler.EXTRA_NOTIFICATION_ID, -1);
        String incomingEventId = value(intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_EVENT_ID), "alert:" + incomingId);
        String type = intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_REMINDER_TYPE);
        boolean incomingWake = "wake".equals(type);
        String priority = value(intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_PRIORITY), incomingWake ? "high" : "medium");
        boolean incomingTestOnly = intent.getBooleanExtra(FlowdayTaskReminderScheduler.EXTRA_TEST_ONLY, false);
        if (incomingId <= 0 || (!incomingWake && !"high".equalsIgnoreCase(priority))) {
            if (alertId <= 0) stopSelf(startId);
            return;
        }
        String lastStoppedEventId = preferences(this).getString(KEY_LAST_STOPPED_EVENT_ID, "");
        if (!incomingTestOnly && incomingEventId.equals(lastStoppedEventId)) {
            Log.i(TAG, "Ignoring a high-priority reminder the user already stopped: " + incomingEventId);
            if (alertId <= 0) stopSelf(startId);
            return;
        }

        long now = System.currentTimeMillis();
        long incomingDueAt = intent.getLongExtra(FlowdayTaskReminderScheduler.EXTRA_DUE_AT, now);
        long incomingDeadline = incomingDueAt + MAX_RING_DURATION_MS;
        if (incomingDeadline <= now) {
            if (alertId <= 0) stopSelf(startId);
            return;
        }
        if (alertId == incomingId && incomingEventId.equals(eventId) && !stopping) return;
        if (alertId > 0 && !stopping) stopCurrentAlert(true, false);

        alertId = incomingId;
        eventId = incomingEventId;
        taskId = value(intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_TASK_ID), "");
        taskDate = value(intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_TASK_DATE), "");
        scheduledTime = value(intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_SCHEDULED_TIME), "");
        title = value(intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_TITLE), "FlowDay reminder");
        body = value(intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_BODY), "High-priority reminder");
        channelId = value(intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_CHANNEL_ID), "flowday_high_sound_vibrate_v1");
        dueAt = incomingDueAt;
        deadlineAt = incomingDeadline;
        wakeReminder = incomingWake;
        testOnly = incomingTestOnly;
        stopping = false;

        try {
            FlowdayTaskReminderScheduler.ensureNotificationChannel(this, channelId);
            persistActive();
            Notification notification = buildOngoingNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(alertId, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(alertId, notification);
            }
            acquireWakeLock();
            scheduleTimeout();
            startVibration();
            startAudio();
        } catch (Exception exception) {
            Log.e(TAG, "Could not start the FlowDay high-priority alert", exception);
            stopCurrentAlert(false, true);
        }
    }

    private Notification buildOngoingNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setData(Uri.parse((wakeReminder ? "flowday://open-wake/" : "flowday://open-task/") + alertId));
        if (!wakeReminder) openIntent.putExtra(FlowdayTaskReminderScheduler.EXTRA_TASK_ID, taskId);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(this, alertId, openIntent, pendingIntentFlags());

        Notification.Builder builder = new Notification.Builder(this, channelId)
            .setSmallIcon(R.drawable.ic_stat_flowday)
            .setColor(Color.BLACK)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setPriority(Notification.PRIORITY_MAX)
            .setShowWhen(true)
            .setWhen(dueAt)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(contentIntent)
            .addAction(FlowdayTaskReminderScheduler.createStopHighAlertAction(this, alertId, eventId));

        if (!wakeReminder) {
            builder.addAction(FlowdayTaskReminderScheduler.createConfirmationAction(
                this, alertId, taskId, taskDate, scheduledTime, title, body, "high",
                channelId, dueAt, eventId, testOnly
            ));
        }
        return builder.build();
    }

    private void startAudio() {
        if (!channelId.contains("_sound_")) return;
        Uri soundUri;
        if (FlowdayTaskReminderScheduler.isValidWaveResource(this, "flowday_alert")) {
            soundUri = Uri.parse("android.resource://" + getPackageName() + "/raw/flowday_alert");
        } else {
            soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (soundUri == null) soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        }
        if (soundUri != null) startAudioPlayer(soundUri, false);
    }

    private void startAudioPlayer(Uri uri, boolean fallback) {
        releaseAudioPlayer();
        try {
            MediaPlayer player = new MediaPlayer();
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(AudioAttributes.USAGE_ALARM)
                .build();
            player.setAudioAttributes(attributes);
            player.setDataSource(this, uri);
            player.setLooping(true);
            player.setOnPreparedListener(prepared -> {
                if (stopping || mediaPlayer != prepared) return;
                requestAudioFocus(attributes);
                try { prepared.start(); }
                catch (Exception exception) { Log.w(TAG, "Could not play the FlowDay alert audio", exception); }
            });
            player.setOnErrorListener((failed, what, extra) -> {
                if (!fallback) {
                    Uri defaultUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
                    if (defaultUri == null) defaultUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                    if (defaultUri != null) startAudioPlayer(defaultUri, true);
                } else {
                    Log.w(TAG, "The Android default alarm sound could not be played (" + what + ", " + extra + ").");
                }
                return true;
            });
            mediaPlayer = player;
            player.prepareAsync();
        } catch (Exception exception) {
            Log.w(TAG, "Could not prepare FlowDay alert audio", exception);
            if (!fallback) {
                Uri defaultUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
                if (defaultUri == null) defaultUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                if (defaultUri != null) startAudioPlayer(defaultUri, true);
            }
        }
    }

    private void requestAudioFocus(AudioAttributes attributes) {
        if (audioManager == null) audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener(focusChange -> {
                if (focusChange <= AudioManager.AUDIOFOCUS_LOSS_TRANSIENT && mediaPlayer != null && mediaPlayer.isPlaying()) {
                    try { mediaPlayer.pause(); } catch (Exception ignored) { }
                } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN && mediaPlayer != null && !mediaPlayer.isPlaying() && !stopping) {
                    try { mediaPlayer.start(); } catch (Exception ignored) { }
                }
            })
            .build();
        audioManager.requestAudioFocus(audioFocusRequest);
    }

    private void startVibration() {
        if (!channelId.contains("_vibrate_")) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager manager = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            vibrator = manager == null ? null : manager.getDefaultVibrator();
        } else {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        }
        if (vibrator == null || !vibrator.hasVibrator()) return;
        try { vibrator.vibrate(VibrationEffect.createWaveform(VIBRATION_PATTERN, 0)); }
        catch (Exception exception) { Log.w(TAG, "Could not vibrate for the FlowDay high-priority alert", exception); }
    }

    private void scheduleTimeout() {
        long remaining = Math.max(0L, deadlineAt - System.currentTimeMillis());
        timeoutRunnable = () -> stopCurrentAlert(true, true);
        handler.postDelayed(timeoutRunnable, remaining);

        AlarmManager alarms = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        PendingIntent timeoutIntent = timeoutPendingIntent(PendingIntent.FLAG_UPDATE_CURRENT | immutableFlag());
        if (alarms == null || timeoutIntent == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarms.canScheduleExactAlarms()) {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, deadlineAt, timeoutIntent);
            } else {
                try { alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, deadlineAt, timeoutIntent); }
                catch (SecurityException exception) { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, deadlineAt, timeoutIntent); }
            }
        } catch (Exception exception) {
            Log.w(TAG, "Could not schedule the FlowDay alert timeout alarm", exception);
        }
    }

    private void acquireWakeLock() {
        PowerManager manager = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (manager == null) return;
        try {
            wakeLock = manager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FlowDay:HighPriorityAlarm");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(Math.max(1000L, deadlineAt - System.currentTimeMillis()));
        } catch (Exception exception) {
            Log.w(TAG, "Could not acquire a short FlowDay alarm wake lock", exception);
        }
    }

    private void stopCurrentAlert(boolean timedOut, boolean stopService) {
        if (stopping) return;
        stopping = true;
        int oldId = alertId;
        String oldEventId = eventId;
        if (timeoutRunnable != null) handler.removeCallbacks(timeoutRunnable);
        timeoutRunnable = null;
        cancelTimeout(this, oldId, oldEventId);
        releaseAudioPlayer();
        if (vibrator != null) {
            try { vibrator.cancel(); } catch (Exception ignored) { }
            vibrator = null;
        }
        if (audioManager != null && audioFocusRequest != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try { audioManager.abandonAudioFocusRequest(audioFocusRequest); } catch (Exception ignored) { }
        }
        audioFocusRequest = null;
        if (wakeLock != null) {
            try { if (wakeLock.isHeld()) wakeLock.release(); } catch (Exception ignored) { }
            wakeLock = null;
        }
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null && oldId > 0) manager.cancel(oldId);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        if (!oldEventId.isEmpty()) clearActive(preferences(this), oldEventId);
        alertId = -1;
        eventId = "";
        taskId = "";
        if (timedOut) Log.i(TAG, "High-priority reminder stopped after its five-minute limit.");
        if (stopService) stopSelf();
    }

    private void persistActive() {
        preferences(this).edit()
            .putInt(KEY_ACTIVE_ID, alertId)
            .putString(KEY_ACTIVE_EVENT_ID, eventId)
            .putString(KEY_ACTIVE_TASK_ID, taskId)
            .putLong(KEY_ACTIVE_DEADLINE, deadlineAt)
            .putBoolean(KEY_ACTIVE_WAKE, wakeReminder)
            .putBoolean(KEY_ACTIVE_TEST_ONLY, testOnly)
            .putString(KEY_ACTIVE_TITLE, title)
            .putString(KEY_ACTIVE_BODY, body)
            .putString(KEY_ACTIVE_CHANNEL, channelId)
            .putString(KEY_ACTIVE_TASK_DATE, taskDate)
            .putString(KEY_ACTIVE_SCHEDULED_TIME, scheduledTime)
            .commit();
    }

    private static void clearActive(SharedPreferences preferences, String oldEventId) {
        SharedPreferences.Editor editor = preferences.edit()
            .remove(KEY_ACTIVE_ID)
            .remove(KEY_ACTIVE_EVENT_ID)
            .remove(KEY_ACTIVE_TASK_ID)
            .remove(KEY_ACTIVE_DEADLINE)
            .remove(KEY_ACTIVE_WAKE)
            .remove(KEY_ACTIVE_TEST_ONLY)
            .remove(KEY_ACTIVE_TITLE)
            .remove(KEY_ACTIVE_BODY)
            .remove(KEY_ACTIVE_CHANNEL)
            .remove(KEY_ACTIVE_TASK_DATE)
            .remove(KEY_ACTIVE_SCHEDULED_TIME);
        if (oldEventId != null && !oldEventId.isEmpty()) editor.putString(KEY_LAST_STOPPED_EVENT_ID, oldEventId);
        editor.commit();
    }

    private Intent restoreIntent() {
        SharedPreferences preferences = preferences(this);
        int id = preferences.getInt(KEY_ACTIVE_ID, -1);
        String activeEventId = preferences.getString(KEY_ACTIVE_EVENT_ID, "");
        long deadline = preferences.getLong(KEY_ACTIVE_DEADLINE, 0L);
        if (id <= 0 || activeEventId.isEmpty() || deadline <= System.currentTimeMillis()) return null;
        long due = deadline - MAX_RING_DURATION_MS;
        Intent intent = new Intent(this, FlowdayHighPriorityAlarmService.class);
        intent.setAction(ACTION_START);
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_NOTIFICATION_ID, id);
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_EVENT_ID, activeEventId);
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_REMINDER_TYPE, preferences.getBoolean(KEY_ACTIVE_WAKE, false) ? "wake" : "task");
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_TASK_ID, preferences.getString(KEY_ACTIVE_TASK_ID, ""));
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_TASK_DATE, preferences.getString(KEY_ACTIVE_TASK_DATE, ""));
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_SCHEDULED_TIME, preferences.getString(KEY_ACTIVE_SCHEDULED_TIME, ""));
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_TITLE, preferences.getString(KEY_ACTIVE_TITLE, "FlowDay reminder"));
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_BODY, preferences.getString(KEY_ACTIVE_BODY, "High-priority reminder"));
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_PRIORITY, "high");
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_CHANNEL_ID, preferences.getString(KEY_ACTIVE_CHANNEL, "flowday_high_sound_vibrate_v1"));
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_DUE_AT, due);
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_TEST_ONLY, preferences.getBoolean(KEY_ACTIVE_TEST_ONLY, false));
        return intent;
    }

    private static void cancelTimeout(Context context, int id, String key) {
        if (context == null || id <= 0) return;
        Intent intent = new Intent(context, FlowdayTaskReminderReceiver.class);
        intent.setAction(ACTION_STOP);
        intent.setData(Uri.parse("flowday://high-timeout/" + id));
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_NOTIFICATION_ID, id);
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_EVENT_ID, key == null ? "" : key);
        PendingIntent pending = PendingIntent.getBroadcast(context, timeoutRequestCode(id), intent,
            PendingIntent.FLAG_NO_CREATE | immutableFlag());
        if (pending == null) return;
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms != null) alarms.cancel(pending);
        pending.cancel();
    }

    private PendingIntent timeoutPendingIntent(int flags) {
        if (alertId <= 0) return null;
        Intent intent = new Intent(this, FlowdayTaskReminderReceiver.class);
        intent.setAction(ACTION_STOP);
        intent.setData(Uri.parse("flowday://high-timeout/" + alertId));
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_NOTIFICATION_ID, alertId);
        intent.putExtra(FlowdayTaskReminderScheduler.EXTRA_EVENT_ID, eventId);
        return PendingIntent.getBroadcast(this, timeoutRequestCode(alertId), intent, flags);
    }

    private static int timeoutRequestCode(int id) {
        return id ^ 0x40000000;
    }

    private void releaseAudioPlayer() {
        if (mediaPlayer == null) return;
        try { if (mediaPlayer.isPlaying()) mediaPlayer.stop(); } catch (Exception ignored) { }
        try { mediaPlayer.reset(); } catch (Exception ignored) { }
        try { mediaPlayer.release(); } catch (Exception ignored) { }
        mediaPlayer = null;
    }

    private static int pendingIntentFlags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | immutableFlag();
    }

    private static int immutableFlag() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0;
    }

    private static String value(String value, String fallback) {
        return value == null || value.trim().isEmpty() ? fallback : value;
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }
}
