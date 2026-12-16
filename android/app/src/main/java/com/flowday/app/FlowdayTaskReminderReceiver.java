package com.flowday.app;

import android.app.AlarmManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * Posts scheduled task, routine, and wake-up reminders; Confirm Task is handled
 * directly in the background. Only opening a notification starts MainActivity.
 */
public final class FlowdayTaskReminderReceiver extends BroadcastReceiver {
    private static final String TAG = "FlowDayTaskReminder";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_TIME_CHANGED.equals(action)
            || "android.intent.action.DATE_CHANGED".equals(action)
            || Intent.ACTION_TIMEZONE_CHANGED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            || AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(action)) {
            FlowdayTaskReminderScheduler.restoreTaskReminders(context.getApplicationContext());
            return;
        }
        if (FlowdayTaskReminderScheduler.ACTION_SHOW_TASK_REMINDER.equals(action)) {
            FlowdayTaskReminderScheduler.showTaskReminder(context.getApplicationContext(), intent);
            return;
        }
        if (FlowdayHighPriorityAlarmService.ACTION_STOP.equals(action)) {
            String eventId = intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_EVENT_ID);
            int id = intent.getIntExtra(FlowdayTaskReminderScheduler.EXTRA_NOTIFICATION_ID, -1);
            FlowdayHighPriorityAlarmService.stop(context.getApplicationContext(), eventId);
            if (id > 0) FlowdayTaskReminderScheduler.cancelDisplayedNotification(context.getApplicationContext(), id);
            return;
        }
        if (FlowdayTaskReminderScheduler.ACTION_CONFIRM_TASK.equals(action)) {
            boolean saved = FlowdayTaskReminderScheduler.recordTaskCompletion(context.getApplicationContext(), intent);
            if (saved) {
                int id = intent.getIntExtra(FlowdayTaskReminderScheduler.EXTRA_NOTIFICATION_ID, -1);
                FlowdayTaskReminderScheduler.cancelDisplayedNotification(context.getApplicationContext(), id);
                FlowdayHighPriorityAlarmService.stop(context.getApplicationContext(), intent.getStringExtra(FlowdayTaskReminderScheduler.EXTRA_EVENT_ID));
            } else {
                // Do not dismiss the alert if the durable receipt could not be
                // written. Leaving it visible gives the user a safe retry path.
                Log.e(TAG, "Task confirmation was not saved; leaving the notification available to retry.");
            }
        }
    }
}
