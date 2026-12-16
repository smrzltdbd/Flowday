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
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;

/**
 * Android-only task reminder scheduling and durable notification-action storage.
 * The BroadcastReceiver path is independent of the Capacitor Activity/WebView.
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

    private static final String PREFS_NAME = "flowday_background_notifications";
    private static final String KEY_TASK_REMINDERS = "scheduled_task_reminders";
    private static final String KEY_PENDING_COMPLETIONS = "pending_task_completions";
    private static final String DEFAULT_CHANNEL_ID = "flowday_reminders_sound_vibrate_v1";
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
            String taskId = raw.optString("taskId", "").trim();
            long at = raw.optLong("at", 0L);
            if (id <= 0 || taskId.isEmpty() || at <= now + 1000 || !seenIds.add(id)) continue;

            JSONObject reminder = normalizeReminder(raw, id, taskId, at, false);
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
            JSONObject reminder = normalizeReminder(raw, id, taskId.trim(), at, true);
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
                if (reminder == null || reminder.optLong("at", 0L) <= now + 1000) continue;
                future.put(reminder);
            }
            if (!preferences.edit().putString(KEY_TASK_REMINDERS, future.toString()).commit()) {
                Log.e(TAG, "Could not persist restored FlowDay task reminder schedule");
                return;
            }
            for (int index = 0; index < future.length(); index++) {
                JSONObject reminder = future.optJSONObject(index);
                if (reminder != null) scheduleAlarm(context, reminder);
            }
        }
    }

    static void showTaskReminder(Context context, Intent intent) {
        int id = intent.getIntExtra(EXTRA_NOTIFICATION_ID, -1);
        String taskId = intent.getStringExtra(EXTRA_TASK_ID);
        if (id <= 0 || taskId == null || taskId.trim().isEmpty()) return;

        String title = nonEmpty(intent.getStringExtra(EXTRA_TITLE), "FlowDay reminder");
        String body = nonEmpty(intent.getStringExtra(EXTRA_BODY), "Scheduled task reminder");
        String channelId = nonEmpty(intent.getStringExtra(EXTRA_CHANNEL_ID), DEFAULT_CHANNEL_ID);
        long dueAt = intent.getLongExtra(EXTRA_DUE_AT, System.currentTimeMillis());
        String eventId = nonEmpty(intent.getStringExtra(EXTRA_EVENT_ID), "task:" + id + ":" + taskId);
        String taskDate = nonEmpty(intent.getStringExtra(EXTRA_TASK_DATE), "");
        String scheduledTime = nonEmpty(intent.getStringExtra(EXTRA_SCHEDULED_TIME), "");
        String priority = nonEmpty(intent.getStringExtra(EXTRA_PRIORITY), "medium");
        boolean testOnly = intent.getBooleanExtra(EXTRA_TEST_ONLY, false);

        try {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null || !canPostNotifications(context, manager)) {
                removeStoredReminder(context, id);
                return;
            }
            ensureChannel(context, manager, channelId);

            Intent openIntent = new Intent(context, MainActivity.class);
            openIntent.setData(Uri.parse("flowday://open-task/" + id));
            openIntent.putExtra(EXTRA_TASK_ID, taskId);
            openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent contentIntent = PendingIntent.getActivity(context, id, openIntent, pendingIntentFlags());

            Intent confirmIntent = confirmationIntent(
                context, id, taskId, taskDate, scheduledTime, title, body, priority,
                channelId, dueAt, eventId, testOnly
            );
            PendingIntent confirmPendingIntent = PendingIntent.getBroadcast(context, id, confirmIntent, pendingIntentFlags());
            Notification.Action confirmAction = new Notification.Action.Builder(
                Icon.createWithResource(context, R.drawable.ic_stat_flowday),
                "Confirm Task",
                confirmPendingIntent
            ).build();

            Notification notification = new Notification.Builder(context, channelId)
                .setSmallIcon(R.drawable.ic_stat_flowday)
                .setColor(Color.BLACK)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setCategory(Notification.CATEGORY_REMINDER)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setPriority(Notification.PRIORITY_HIGH)
                .setShowWhen(true)
                .setWhen(dueAt)
                .setAutoCancel(true)
                .setContentIntent(contentIntent)
                .addAction(confirmAction)
                .build();
            manager.notify(id, notification);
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

    private static JSONObject normalizeReminder(JSONObject raw, int id, String taskId, long at, boolean testOnly) throws JSONException {
        String taskDate = raw.optString("taskDate", "");
        String scheduledTime = raw.optString("scheduledTime", "");
        String eventId = testOnly
            ? "test:" + id + ":" + taskId
            : "task:" + id + ":" + taskId + ":" + taskDate;
        JSONObject reminder = new JSONObject();
        reminder.put("id", id);
        reminder.put("taskId", taskId);
        reminder.put("taskDate", taskDate);
        reminder.put("scheduledTime", scheduledTime);
        reminder.put("title", nonEmpty(raw.optString("title", ""), "FlowDay reminder"));
        reminder.put("body", nonEmpty(raw.optString("body", ""), "Scheduled task reminder"));
        reminder.put("priority", nonEmpty(raw.optString("priority", ""), "medium"));
        reminder.put("channelId", nonEmpty(raw.optString("channelId", ""), DEFAULT_CHANNEL_ID));
        reminder.put("at", at);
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
        intent.setData(Uri.parse("flowday://task-reminder/" + id));
        intent.putExtra(EXTRA_NOTIFICATION_ID, id);
        intent.putExtra(EXTRA_TASK_ID, reminder.optString("taskId", ""));
        intent.putExtra(EXTRA_TASK_DATE, reminder.optString("taskDate", ""));
        intent.putExtra(EXTRA_SCHEDULED_TIME, reminder.optString("scheduledTime", ""));
        intent.putExtra(EXTRA_TITLE, reminder.optString("title", "FlowDay reminder"));
        intent.putExtra(EXTRA_BODY, reminder.optString("body", "Scheduled task reminder"));
        intent.putExtra(EXTRA_PRIORITY, reminder.optString("priority", "medium"));
        intent.putExtra(EXTRA_CHANNEL_ID, reminder.optString("channelId", DEFAULT_CHANNEL_ID));
        intent.putExtra(EXTRA_DUE_AT, reminder.optLong("at", 0L));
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

    private static void cancelStoredReminders(Context context, JSONArray stored) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null || stored == null) return;
        for (int index = 0; index < stored.length(); index++) {
            JSONObject reminder = stored.optJSONObject(index);
            if (reminder == null) continue;
            int id = reminder.optInt("id", -1);
            if (id <= 0) continue;
            Intent intent = new Intent(context, FlowdayTaskReminderReceiver.class);
            intent.setAction(ACTION_SHOW_TASK_REMINDER);
            intent.setData(Uri.parse("flowday://task-reminder/" + id));
            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                context, id, intent, PendingIntent.FLAG_NO_CREATE | immutableFlag()
            );
            if (pendingIntent != null) {
                alarmManager.cancel(pendingIntent);
                pendingIntent.cancel();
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
            channelId, "FlowDay task reminders", NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Scheduled FlowDay task and routine reminders with a Confirm Task action.");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.enableVibration(channelId.contains("_vibrate_"));
        if (channelId.contains("_sound_")) {
            AudioAttributes audioAttributes = new AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .build();
            Uri sound = Uri.parse("android.resource://" + context.getPackageName() + "/raw/flowday_alert");
            channel.setSound(sound, audioAttributes);
        } else {
            channel.setSound(null, null);
        }
        manager.createNotificationChannel(channel);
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
