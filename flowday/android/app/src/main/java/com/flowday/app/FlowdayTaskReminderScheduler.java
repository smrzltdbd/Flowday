package com.flowday.app;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Android-only scheduling for FlowDay task/routine and daily wake-up reminders,
 * plus durable notification-action storage. This path is independent of the WebView.
 */
final class FlowdayTaskReminderScheduler {
    static final String ACTION_SHOW_TASK_REMINDER = "com.flowday.app.action.SHOW_TASK_REMINDER";
    static final String ACTION_CONFIRM_TASK = "com.flowday.app.action.CONFIRM_TASK";

    static final String EXTRA_NOTIFICATION_ID = "flowday_notification_id";
    static final String EXTRA_TASK_ID = "flowday_task_id";
    static final String EXTRA_TASK_DATE = "flowday_task_date";
    static final String EXTRA_SCHEDULED_TIME = "flowday_scheduled_time";
    static final String EXTRA_TITLE = "flowday_task_title";
    static final String EXTRA_BODY = "flowday_notification_body";
    static final String EXTRA_PRIORITY = "flowday_task_priority";
    static final String EXTRA_CHANNEL_ID = "flowday_notification_channel";
    static final String EXTRA_DUE_AT = "flowday_notification_due_at";
    static final String EXTRA_EVENT_ID = "flowday_completion_event_id";
    static final String EXTRA_TEST_ONLY = "flowday_test_only";
    static final String EXTRA_REMINDER_TYPE = "flowday_reminder_type";
    static final String EXTRA_REMINDER_DATE = "flowday_reminder_date";
    static final String EXTRA_REMINDER_TIME = "flowday_reminder_time";

    private static final String PREFS_NAME = "flowday_background_notifications";
    private static final String KEY_TASK_REMINDERS = "scheduled_task_reminders";
    private static final String KEY_PENDING_COMPLETIONS = "pending_task_completions";
    private static final String DEFAULT_CHANNEL_ID = "flowday_reminders_sound_vibrate_v1";
    private static final String DEFAULT_HIGH_CHANNEL_ID = "flowday_high_sound_vibrate_v1";
    private static final long HIGH_ALERT_MAX_DURATION_MS = 5L * 60L * 1000L;
    private static final long RESTORE_CATCH_UP_GRACE_MS = 10L * 60L * 1000L;
    private static final long RESTORE_MIN_DELAY_MS = 1500L;
    private static final Object STORE_LOCK = new Object();
    private static final String TAG = "FlowDayTaskReminder";

    private FlowdayTaskReminderScheduler() {}

    static int syncTaskReminders(Context context, JSONArray incoming) throws JSONException {
        JSONArray prior;
        JSONArray next = new JSONArray();
        Set<Integer> seenIds = new HashSet<>();
        long now = System.currentTimeMillis();
        JSONArray source = incoming == null ? new JSONArray() : incoming;

        for (int index = 0; index < source.length(); index++) {
            JSONObject raw = source.optJSONObject(index);
            if (raw == null) continue;
            int id = raw.optInt("id", -1);
            String type = "wake".equals(raw.optString("type", "task")) ? "wake" : "task";
            String taskId = raw.optString("taskId", "").trim();
            String priority = raw.optString("priority", "medium").trim().toLowerCase(Locale.US);
            long at = raw.optLong("at", 0L);
            if (id <= 0 || ("task".equals(type) && taskId.isEmpty())
                || ("task".equals(type) && "low".equals(priority))
                || at <= now + 1000 || !seenIds.add(id)) continue;

            JSONObject reminder = normalizeReminder(raw, id, taskId, type, at, false);
            next.put(reminder);
        }

        synchronized (STORE_LOCK) {
            SharedPreferences preferences = preferences(context);
            prior = parseArray(preferences.getString(KEY_TASK_REMINDERS, "[]"));
            // Persist the replacement list before cancelling old alarms. If the
            // process is killed during scheduling, the boot receiver can restore it.
            if (!preferences.edit().putString(KEY_TASK_REMINDERS, next.toString()).commit()) {
                throw new IllegalStateException("Could not persist FlowDay task reminder schedule.");
            }
            cancelStoredReminders(context, prior);
            int scheduled = 0;
            for (int index = 0; index < next.length(); index++) {
                JSONObject reminder = next.optJSONObject(index);
                if (reminder != null && scheduleAlarm(context, reminder)) scheduled++;
            }
            return scheduled;
        }
    }

    static int scheduleTestTaskReminder(
        Context context,
        int id,
        String taskId,
        String taskDate,
        String scheduledTime,
        String title,
        String body,
        String priority,
        String channelId,
        long delayMs
    ) {
        if (id <= 0 || taskId == null || taskId.trim().isEmpty()) return 0;
        long at = System.currentTimeMillis() + Math.max(1000L, delayMs);
        try {
            JSONObject raw = new JSONObject();
            raw.put("id", id);
            raw.put("taskId", taskId);
            raw.put("taskDate", taskDate == null ? "" : taskDate);
            raw.put("scheduledTime", scheduledTime == null ? "" : scheduledTime);
            raw.put("title", title == null ? "FlowDay test task" : title);
            raw.put("body", body == null ? "Priority High · test only" : body);
            raw.put("priority", priority == null ? "high" : priority);
            raw.put("channelId", channelId == null ? "" : channelId);
            raw.put("type", "task");
            JSONObject reminder = normalizeReminder(raw, id, taskId.trim(), "task", at, true);
            return scheduleAlarm(context, reminder) ? 1 : 0;
        } catch (JSONException exception) {
            Log.e(TAG, "Could not build test task reminder", exception);
            return 0;
        }
    }

    static JSONArray getPendingTaskCompletions(Context context) {
        synchronized (STORE_LOCK) {
            return parseArray(preferences(context).getString(KEY_PENDING_COMPLETIONS, "[]"));
        }
    }

    static int acknowledgeTaskCompletions(Context context, Set<String> eventIds) throws JSONException {
        if (eventIds == null || eventIds.isEmpty()) return 0;
        synchronized (STORE_LOCK) {
            SharedPreferences preferences = preferences(context);
            JSONArray pending = parseArray(preferences.getString(KEY_PENDING_COMPLETIONS, "[]"));
            JSONArray remaining = new JSONArray();
            int removed = 0;
            for (int index = 0; index < pending.length(); index++) {
                JSONObject completion = pending.optJSONObject(index);
                if (completion == null) continue;
                String eventId = completion.optString("eventId", "");
                if (eventIds.contains(eventId)) removed++;
                else remaining.put(completion);
            }
            if (removed > 0 && !preferences.edit().putString(KEY_PENDING_COMPLETIONS, remaining.toString()).commit()) {
                throw new IllegalStateException("Could not acknowledge saved FlowDay task completions.");
            }
            return removed;
        }
    }

    static void restoreTaskReminders(Context context) {
        synchronized (STORE_LOCK) {
            SharedPreferences preferences = preferences(context);
            JSONArray stored = parseArray(preferences.getString(KEY_TASK_REMINDERS, "[]"));
            JSONArray future = new JSONArray();
            long now = System.currentTimeMillis();
            for (int index = 0; index < stored.length(); index++) {
                JSONObject reminder = stored.optJSONObject(index);
                if (reminder == null) continue;
                long dueAt = localTriggerAt(reminder);
                long at = dueAt;
                if (dueAt <= 0 || "low".equalsIgnoreCase(reminder.optString("priority", "medium"))) continue;
                if (at <= now + 1000) {
                    long overdueBy = now - at;
                    long catchUpGrace = "high".equalsIgnoreCase(reminder.optString("priority", "medium"))
                        || "wake".equals(reminder.optString("type", "task"))
                        ? HIGH_ALERT_MAX_DURATION_MS : RESTORE_CATCH_UP_GRACE_MS;
                    if (overdueBy > catchUpGrace) continue;
                    at = now + RESTORE_MIN_DELAY_MS;
                }
                try {
                    reminder.put("dueAt", dueAt);
                    reminder.put("at", at);
                    future.put(reminder);
                } catch (JSONException exception) {
                    Log.w(TAG, "Could not update restored reminder time", exception);
                }
            }
            // Save the canonical replacement before restoring alarms. Cancel the
            // old PendingIntents as well, because this method also handles clock,
            // time-zone, exact-alarm-permission, and app-update broadcasts.
            if (!preferences.edit().putString(KEY_TASK_REMINDERS, future.toString()).commit()) {
                Log.e(TAG, "Could not persist restored FlowDay reminder schedule");
                return;
            }
            cancelStoredReminders(context, stored);
            for (int index = 0; index < future.length(); index++) {
                JSONObject reminder = future.optJSONObject(index);
                if (reminder != null) scheduleAlarm(context, reminder);
            }
        }
    }

    static JSONObject getReminderDiagnostics(Context context) throws JSONException {
        synchronized (STORE_LOCK) {
            JSONArray stored = parseArray(preferences(context).getString(KEY_TASK_REMINDERS, "[]"));
            long now = System.currentTimeMillis();
            int pending = 0;
            long nextAt = 0L;
            for (int index = 0; index < stored.length(); index++) {
                JSONObject reminder = stored.optJSONObject(index);
                if (reminder == null) continue;
                long at = reminder.optLong("at", 0L);
                if (at <= now + 1000) continue;
                pending++;
                if (nextAt == 0L || at < nextAt) nextAt = at;
            }
            NotificationManager notifications = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            boolean exactAlarm = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                || (alarms != null && alarms.canScheduleExactAlarms());
            JSONObject highAlert = FlowdayHighPriorityAlarmService.getDiagnostics(context);
            return new JSONObject()
                .put("scheduledCount", pending)
                .put("nextAt", nextAt)
                .put("notificationPermissionGranted", notifications != null && canPostNotifications(context, notifications))
                .put("exactAlarmAccess", exactAlarm)
                .put("activeNotificationChannelCount", countExistingChannels(context))
                .put("alertSoundValid", isValidWaveResource(context, "flowday_alert"))
                .put("silenceSoundValid", isValidWaveResource(context, "flowday_silence"))
                .put("highPriorityAlertActive", highAlert.optBoolean("active", false))
                .put("activeHighPriorityEventId", highAlert.optString("eventId", ""))
                .put("activeHighPriorityTaskId", highAlert.optString("taskId", ""))
                .put("highPriorityAlertDeadline", highAlert.optLong("deadlineAt", 0L))
                .put("lastStoppedHighPriorityEventId", highAlert.optString("lastStoppedEventId", ""));
        }
    }

    static JSONObject ensureNotificationChannels(Context context) throws JSONException {
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        boolean alertSoundValid = isValidWaveResource(context, "flowday_alert");
        boolean silenceSoundValid = isValidWaveResource(context, "flowday_silence");
        int ensured = 0;
        if (manager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            String[] ids = {
                "flowday_reminders_sound_vibrate_v1",
                "flowday_reminders_sound_still_v1",
                "flowday_reminders_quiet_vibrate_v1",
                "flowday_reminders_quiet_still_v1",
                "flowday_high_sound_vibrate_v1",
                "flowday_high_sound_still_v1",
                "flowday_high_quiet_vibrate_v1",
                "flowday_high_quiet_still_v1",
            };
            for (String id : ids) {
                ensureChannel(context, manager, id);
                if (manager.getNotificationChannel(id) != null) ensured++;
            }
        }
        return new JSONObject()
            .put("ensuredChannels", ensured)
            .put("alertSoundValid", alertSoundValid)
            .put("silenceSoundValid", silenceSoundValid)
            .put("fallbackToSystemSound", !alertSoundValid);
    }

    static void ensureNotificationChannel(Context context, String channelId) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || channelId == null || channelId.trim().isEmpty()) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) ensureChannel(context, manager, channelId);
    }

    private static int countExistingChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return 0;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return 0;
        String[] ids = {
            "flowday_reminders_sound_vibrate_v1", "flowday_reminders_sound_still_v1",
            "flowday_reminders_quiet_vibrate_v1", "flowday_reminders_quiet_still_v1",
            "flowday_high_sound_vibrate_v1", "flowday_high_sound_still_v1",
            "flowday_high_quiet_vibrate_v1", "flowday_high_quiet_still_v1",
        };
        int count = 0;
        for (String id : ids) if (manager.getNotificationChannel(id) != null) count++;
        return count;
    }

    static void showTaskReminder(Context context, Intent intent) {
        int id = intent.getIntExtra(EXTRA_NOTIFICATION_ID, -1);
        String reminderType = intent.getStringExtra(EXTRA_REMINDER_TYPE);
        boolean wakeReminder = "wake".equals(reminderType);
        String taskId = intent.getStringExtra(EXTRA_TASK_ID);
        if (id <= 0 || (!wakeReminder && (taskId == null || taskId.trim().isEmpty()))) return;

        String title = nonEmpty(intent.getStringExtra(EXTRA_TITLE), "FlowDay reminder");
        String body = nonEmpty(intent.getStringExtra(EXTRA_BODY), "Scheduled task reminder");
        String channelId = nonEmpty(intent.getStringExtra(EXTRA_CHANNEL_ID), wakeReminder ? DEFAULT_HIGH_CHANNEL_ID : DEFAULT_CHANNEL_ID);
        long dueAt = intent.getLongExtra(EXTRA_DUE_AT, System.currentTimeMillis());
        String taskDate = nonEmpty(intent.getStringExtra(EXTRA_TASK_DATE), "");
        String scheduledTime = nonEmpty(intent.getStringExtra(EXTRA_SCHEDULED_TIME), "");
        String fallbackEventId = wakeReminder ? "wake:" + id + ":" + taskDate : "task:" + id + ":" + taskId;
        String eventId = nonEmpty(intent.getStringExtra(EXTRA_EVENT_ID), fallbackEventId);
        String priority = nonEmpty(intent.getStringExtra(EXTRA_PRIORITY), wakeReminder ? "high" : "medium").toLowerCase(Locale.US);
        boolean highPriority = wakeReminder || "high".equals(priority);
        boolean testOnly = intent.getBooleanExtra(EXTRA_TEST_ONLY, false);

        if (!wakeReminder && "low".equals(priority)) {
            removeStoredReminder(context, id);
            return;
        }

        try {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null || !canPostNotifications(context, manager)) return;
            ensureChannel(context, manager, channelId);

            if (highPriority && FlowdayHighPriorityAlarmService.start(context, intent)) return;
            if (highPriority) Log.w(TAG, "High-priority foreground alert could not start; posting a one-shot fallback notification.");
            postReminderNotification(context, manager, id, taskId, taskDate, scheduledTime,
                title, body, priority, channelId, dueAt, eventId, testOnly, wakeReminder, highPriority);
        } catch (SecurityException exception) {
            Log.w(TAG, "Notification permission changed before a task reminder could be shown", exception);
        } catch (Exception exception) {
            Log.e(TAG, "Could not show FlowDay task reminder", exception);
        } finally {
            // AlarmManager alarms are one-shot; do not restore an already-delivered
            // reminder after reboot. A later app sync will schedule any still-open task.
            removeStoredReminder(context, id);
        }
    }

    private static void postReminderNotification(
        Context context, NotificationManager manager, int id, String taskId, String taskDate,
        String scheduledTime, String title, String body, String priority, String channelId,
        long dueAt, String eventId, boolean testOnly, boolean wakeReminder, boolean highPriority
    ) {
        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setData(Uri.parse((wakeReminder ? "flowday://open-wake/" : "flowday://open-task/") + id));
        if (!wakeReminder) openIntent.putExtra(EXTRA_TASK_ID, taskId);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(context, id, openIntent, pendingIntentFlags());

        Notification.Builder builder = new Notification.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_flowday)
            .setColor(Color.BLACK)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setCategory(wakeReminder || highPriority ? Notification.CATEGORY_ALARM : Notification.CATEGORY_REMINDER)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setPriority(highPriority ? Notification.PRIORITY_MAX : Notification.PRIORITY_DEFAULT)
            .setShowWhen(true)
            .setWhen(dueAt)
            .setOnlyAlertOnce(true)
            .setAutoCancel(!highPriority)
            .setOngoing(highPriority)
            .setContentIntent(contentIntent);

        if (highPriority) builder.addAction(createStopHighAlertAction(context, id, eventId));
        if (!wakeReminder) {
            builder.addAction(createConfirmationAction(context, id, taskId, taskDate, scheduledTime,
                title, body, priority, channelId, dueAt, eventId, testOnly));
        }
        manager.notify(id, builder.build());
    }

    static Notification.Action createConfirmationAction(
        Context context, int id, String taskId, String taskDate, String scheduledTime,
        String title, String body, String priority, String channelId, long dueAt,
        String eventId, boolean testOnly
    ) {
        Intent confirmIntent = confirmationIntent(
            context, id, taskId, taskDate, scheduledTime, title, body, priority,
            channelId, dueAt, eventId, testOnly
        );
        PendingIntent confirmPendingIntent = PendingIntent.getBroadcast(context, id, confirmIntent, pendingIntentFlags());
        return new Notification.Action.Builder(
            Icon.createWithResource(context, R.drawable.ic_stat_flowday),
            "Confirm Task",
            confirmPendingIntent
        ).build();
    }

    static Notification.Action createStopHighAlertAction(Context context, int id, String eventId) {
        Intent stopIntent = new Intent(context, FlowdayTaskReminderReceiver.class);
        stopIntent.setAction(FlowdayHighPriorityAlarmService.ACTION_STOP);
        stopIntent.setData(Uri.parse("flowday://stop-high-alert/" + id));
        stopIntent.putExtra(EXTRA_NOTIFICATION_ID, id);
        stopIntent.putExtra(EXTRA_EVENT_ID, eventId);
        PendingIntent stopPendingIntent = PendingIntent.getBroadcast(context, id, stopIntent, pendingIntentFlags());
        return new Notification.Action.Builder(
            Icon.createWithResource(context, R.drawable.ic_stat_flowday),
            "Stop",
            stopPendingIntent
        ).build();
    }

    static boolean recordTaskCompletion(Context context, Intent intent) {
        int id = intent.getIntExtra(EXTRA_NOTIFICATION_ID, -1);
        String taskId = intent.getStringExtra(EXTRA_TASK_ID);
        String eventId = intent.getStringExtra(EXTRA_EVENT_ID);
        if (id <= 0 || taskId == null || taskId.trim().isEmpty() || eventId == null || eventId.trim().isEmpty()) return false;

        synchronized (STORE_LOCK) {
            SharedPreferences preferences = preferences(context);
            JSONArray pending = parseArray(preferences.getString(KEY_PENDING_COMPLETIONS, "[]"));
            for (int index = 0; index < pending.length(); index++) {
                JSONObject existing = pending.optJSONObject(index);
                if (existing != null && eventId.equals(existing.optString("eventId", ""))) return true;
            }

            JSONObject completion = new JSONObject();
            try {
                completion.put("eventId", eventId);
                completion.put("taskId", taskId);
                completion.put("taskDate", nonEmpty(intent.getStringExtra(EXTRA_TASK_DATE), ""));
                completion.put("scheduledTime", nonEmpty(intent.getStringExtra(EXTRA_SCHEDULED_TIME), ""));
                completion.put("title", nonEmpty(intent.getStringExtra(EXTRA_TITLE), ""));
                completion.put("priority", nonEmpty(intent.getStringExtra(EXTRA_PRIORITY), "medium"));
                completion.put("notificationId", id);
                completion.put("confirmedAt", System.currentTimeMillis());
                completion.put("testOnly", intent.getBooleanExtra(EXTRA_TEST_ONLY, false));
                pending.put(completion);
                return preferences.edit().putString(KEY_PENDING_COMPLETIONS, pending.toString()).commit();
            } catch (JSONException exception) {
                Log.e(TAG, "Could not serialize FlowDay task completion", exception);
                return false;
            }
        }
    }

    static void cancelDisplayedNotification(Context context, int id) {
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(id);
    }

    private static JSONObject normalizeReminder(
        JSONObject raw, int id, String taskId, String type, long at, boolean testOnly
    ) throws JSONException {
        String reminderType = "wake".equals(type) ? "wake" : "task";
        String taskDate = raw.optString("taskDate", "");
        String scheduledTime = raw.optString("scheduledTime", "");
        String reminderDate = raw.optString("reminderDate", "");
        String reminderTime = raw.optString("reminderTime", "");
        String fallbackEventId = testOnly
            ? "test:" + id + ":" + taskId
            : "wake".equals(reminderType)
                ? "wake:" + id + ":" + taskDate
                : "task:" + id + ":" + taskId + ":" + taskDate;
        String eventId = testOnly
            ? fallbackEventId
            : nonEmpty(raw.optString("eventId", ""), fallbackEventId);
        String priority = "wake".equals(reminderType) || "high".equalsIgnoreCase(raw.optString("priority", ""))
            ? "high"
            : "low".equalsIgnoreCase(raw.optString("priority", "")) ? "low" : "medium";
        JSONObject reminder = new JSONObject();
        reminder.put("id", id);
        reminder.put("type", reminderType);
        reminder.put("taskId", taskId == null ? "" : taskId);
        reminder.put("taskDate", taskDate);
        reminder.put("scheduledTime", scheduledTime);
        reminder.put("reminderDate", reminderDate);
        reminder.put("reminderTime", reminderTime);
        reminder.put("title", nonEmpty(raw.optString("title", ""), "FlowDay reminder"));
        reminder.put("body", nonEmpty(raw.optString("body", ""), "Scheduled reminder"));
        reminder.put("priority", priority);
        reminder.put("channelId", nonEmpty(raw.optString("channelId", ""), "high".equals(priority) ? DEFAULT_HIGH_CHANNEL_ID : DEFAULT_CHANNEL_ID));
        reminder.put("at", at);
        reminder.put("dueAt", at);
        reminder.put("eventId", eventId);
        reminder.put("testOnly", testOnly);
        return reminder;
    }

    private static boolean scheduleAlarm(Context context, JSONObject reminder) {
        int id = reminder.optInt("id", -1);
        long at = reminder.optLong("at", 0L);
        if (id <= 0 || at <= System.currentTimeMillis()) return false;
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return false;

        Intent alarmIntent = reminderIntent(context, reminder);
        PendingIntent pendingIntent = PendingIntent.getBroadcast(context, id, alarmIntent, pendingIntentFlags());
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarmManager.canScheduleExactAlarms()) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pendingIntent);
            } else {
                try {
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pendingIntent);
                } catch (SecurityException exception) {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pendingIntent);
                }
            }
            return true;
        } catch (Exception exception) {
            Log.e(TAG, "Could not schedule FlowDay task reminder " + id, exception);
            return false;
        }
    }

    private static Intent reminderIntent(Context context, JSONObject reminder) {
        int id = reminder.optInt("id", -1);
        Intent intent = new Intent(context, FlowdayTaskReminderReceiver.class);
        intent.setAction(ACTION_SHOW_TASK_REMINDER);
        intent.setData(Uri.parse("flowday://reminder/" + id));
        intent.putExtra(EXTRA_NOTIFICATION_ID, id);
        intent.putExtra(EXTRA_REMINDER_TYPE, reminder.optString("type", "task"));
        intent.putExtra(EXTRA_TASK_ID, reminder.optString("taskId", ""));
        intent.putExtra(EXTRA_TASK_DATE, reminder.optString("taskDate", ""));
        intent.putExtra(EXTRA_SCHEDULED_TIME, reminder.optString("scheduledTime", ""));
        intent.putExtra(EXTRA_REMINDER_DATE, reminder.optString("reminderDate", ""));
        intent.putExtra(EXTRA_REMINDER_TIME, reminder.optString("reminderTime", ""));
        intent.putExtra(EXTRA_TITLE, reminder.optString("title", "FlowDay reminder"));
        intent.putExtra(EXTRA_BODY, reminder.optString("body", "Scheduled task reminder"));
        intent.putExtra(EXTRA_PRIORITY, reminder.optString("priority", "medium"));
        intent.putExtra(EXTRA_CHANNEL_ID, reminder.optString("channelId", DEFAULT_CHANNEL_ID));
        intent.putExtra(EXTRA_DUE_AT, reminder.optLong("dueAt", reminder.optLong("at", 0L)));
        intent.putExtra(EXTRA_EVENT_ID, reminder.optString("eventId", ""));
        intent.putExtra(EXTRA_TEST_ONLY, reminder.optBoolean("testOnly", false));
        return intent;
    }

    private static Intent confirmationIntent(
        Context context, int id, String taskId, String taskDate, String scheduledTime,
        String title, String body, String priority, String channelId, long dueAt,
        String eventId, boolean testOnly
    ) {
        Intent intent = new Intent(context, FlowdayTaskReminderReceiver.class);
        intent.setAction(ACTION_CONFIRM_TASK);
        intent.setData(Uri.parse("flowday://confirm-task/" + id));
        intent.putExtra(EXTRA_NOTIFICATION_ID, id);
        intent.putExtra(EXTRA_TASK_ID, taskId);
        intent.putExtra(EXTRA_TASK_DATE, taskDate);
        intent.putExtra(EXTRA_SCHEDULED_TIME, scheduledTime);
        intent.putExtra(EXTRA_TITLE, title);
        intent.putExtra(EXTRA_BODY, body);
        intent.putExtra(EXTRA_PRIORITY, priority);
        intent.putExtra(EXTRA_CHANNEL_ID, channelId);
        intent.putExtra(EXTRA_DUE_AT, dueAt);
        intent.putExtra(EXTRA_EVENT_ID, eventId);
        intent.putExtra(EXTRA_TEST_ONLY, testOnly);
        return intent;
    }

    private static long localTriggerAt(JSONObject reminder) {
        String date = reminder.optString("reminderDate", "");
        String time = reminder.optString("reminderTime", "");
        if (!date.matches("\\d{4}-\\d{2}-\\d{2}")
            || !time.matches("([01]\\d|2[0-3]):[0-5]\\d")) {
            return reminder.optLong("at", 0L);
        }
        try {
            SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US);
            format.setLenient(true);
            Date parsed = format.parse(date + " " + time);
            return parsed == null ? reminder.optLong("at", 0L) : parsed.getTime();
        } catch (Exception exception) {
            Log.w(TAG, "Could not resolve reminder using the current local time zone", exception);
            return reminder.optLong("at", 0L);
        }
    }

    private static void cancelStoredReminders(Context context, JSONArray stored) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null || stored == null) return;
        for (int index = 0; index < stored.length(); index++) {
            JSONObject reminder = stored.optJSONObject(index);
            if (reminder == null) continue;
            int id = reminder.optInt("id", -1);
            if (id <= 0) continue;
            String[] dataUris = { "flowday://reminder/" + id, "flowday://task-reminder/" + id };
            for (String dataUri : dataUris) {
                Intent intent = new Intent(context, FlowdayTaskReminderReceiver.class);
                intent.setAction(ACTION_SHOW_TASK_REMINDER);
                intent.setData(Uri.parse(dataUri));
                PendingIntent pendingIntent = PendingIntent.getBroadcast(
                    context, id, intent, PendingIntent.FLAG_NO_CREATE | immutableFlag()
                );
                if (pendingIntent != null) {
                    alarmManager.cancel(pendingIntent);
                    pendingIntent.cancel();
                }
            }
        }
    }

    private static void removeStoredReminder(Context context, int id) {
        synchronized (STORE_LOCK) {
            SharedPreferences preferences = preferences(context);
            JSONArray stored = parseArray(preferences.getString(KEY_TASK_REMINDERS, "[]"));
            JSONArray remaining = new JSONArray();
            boolean changed = false;
            for (int index = 0; index < stored.length(); index++) {
                JSONObject reminder = stored.optJSONObject(index);
                if (reminder == null) continue;
                if (reminder.optInt("id", -1) == id) changed = true;
                else remaining.put(reminder);
            }
            if (changed) preferences.edit().putString(KEY_TASK_REMINDERS, remaining.toString()).commit();
        }
    }

    private static void ensureChannel(Context context, NotificationManager manager, String channelId) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || manager.getNotificationChannel(channelId) != null) return;
        NotificationChannel channel = new NotificationChannel(
            channelId, channelName(channelId), NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Scheduled FlowDay task, routine, and wake-up reminders.");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.enableVibration(channelId.contains("_vibrate_"));

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .build();
        if (channelId.contains("_sound_")) {
            Uri sound = isValidWaveResource(context, "flowday_alert")
                ? Uri.parse("android.resource://" + context.getPackageName() + "/raw/flowday_alert")
                : RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            channel.setSound(sound, sound == null ? null : audioAttributes);
        } else if (channelId.contains("_quiet_")) {
            Uri silentSound = isValidWaveResource(context, "flowday_silence")
                ? Uri.parse("android.resource://" + context.getPackageName() + "/raw/flowday_silence")
                : null;
            channel.setSound(silentSound, silentSound == null ? null : audioAttributes);
        } else {
            channel.setSound(null, null);
        }
        manager.createNotificationChannel(channel);
    }

    private static String channelName(String channelId) {
        String variant = channelId.contains("sound_vibrate") ? "Sound and vibration"
            : channelId.contains("sound_still") ? "Sound only"
            : channelId.contains("quiet_vibrate") ? "Vibration only"
            : "Quiet reminders";
        return (channelId.startsWith("flowday_high_") ? "FlowDay · High priority · " : "FlowDay · ") + variant;
    }

    static boolean isValidWaveResource(Context context, String name) {
        int resourceId = context.getResources().getIdentifier(name, "raw", context.getPackageName());
        if (resourceId == 0) return false;
        try (InputStream input = context.getResources().openRawResource(resourceId)) {
            byte[] header = new byte[44];
            int offset = 0;
            while (offset < header.length) {
                int read = input.read(header, offset, header.length - offset);
                if (read < 0) return false;
                offset += read;
            }
            int format = littleEndian16(header, 20);
            int channels = littleEndian16(header, 22);
            long sampleRate = littleEndian32(header, 24);
            int bitsPerSample = littleEndian16(header, 34);
            long dataSize = littleEndian32(header, 40);
            return asciiAt(header, 0, "RIFF") && asciiAt(header, 8, "WAVE")
                && asciiAt(header, 12, "fmt ") && asciiAt(header, 36, "data")
                && format == 1 && channels > 0 && sampleRate > 0
                && bitsPerSample > 0 && dataSize > 0;
        } catch (Exception exception) {
            Log.w(TAG, "FlowDay WAV resource is missing or unreadable: " + name, exception);
            return false;
        }
    }

    private static boolean asciiAt(byte[] bytes, int offset, String value) {
        if (bytes == null || offset < 0 || offset + value.length() > bytes.length) return false;
        for (int index = 0; index < value.length(); index++) {
            if (bytes[offset + index] != (byte) value.charAt(index)) return false;
        }
        return true;
    }

    private static int littleEndian16(byte[] bytes, int offset) {
        return (bytes[offset] & 0xff) | ((bytes[offset + 1] & 0xff) << 8);
    }

    private static long littleEndian32(byte[] bytes, int offset) {
        return ((long) bytes[offset] & 0xffL)
            | (((long) bytes[offset + 1] & 0xffL) << 8)
            | (((long) bytes[offset + 2] & 0xffL) << 16)
            | (((long) bytes[offset + 3] & 0xffL) << 24);
    }

    private static boolean canPostNotifications(Context context, NotificationManager manager) {
        if (!manager.areNotificationsEnabled()) return false;
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private static int pendingIntentFlags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | immutableFlag();
    }

    private static int immutableFlag() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0;
    }

    private static String nonEmpty(String value, String fallback) {
        return value == null || value.trim().isEmpty() ? fallback : value;
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private static JSONArray parseArray(String value) {
        try { return new JSONArray(value == null || value.trim().isEmpty() ? "[]" : value); }
        catch (JSONException exception) { return new JSONArray(); }
    }
}
