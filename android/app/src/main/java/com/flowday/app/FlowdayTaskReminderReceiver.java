package com.flowday.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * Posts scheduled task reminders and handles Confirm Task directly in the
 * background. Neither action starts MainActivity or the WebView.
 */
public final class FlowdayTaskReminderReceiver extends BroadcastReceiver {
    private static final String TAG = "FlowDayTaskReminder";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)) {
            FlowdayTaskReminderScheduler.restoreTaskReminders(context.getApplicationContext());
            return;
        }
        if (FlowdayTaskReminderScheduler.ACTION_SHOW_TASK_REMINDER.equals(action)) {
            FlowdayTaskReminderScheduler.showTaskReminder(context.getApplicationContext(), intent);
            return;
        }
        if (FlowdayTaskReminderScheduler.ACTION_CONFIRM_TASK.equals(action)) {
            boolean saved = FlowdayTaskReminderScheduler.recordTaskCompletion(context.getApplicationContext(), intent);
            if (saved) {
                int id = intent.getIntExtra(FlowdayTaskReminderScheduler.EXTRA_NOTIFICATION_ID, -1);
                FlowdayTaskReminderScheduler.cancelDisplayedNotification(context.getApplicationContext(), id);
            } else {
                // Do not dismiss the alert if the durable receipt could not be
                // written. Leaving it visible gives the user a safe retry path.
                Log.e(TAG, "Task confirmation was not saved; leaving the notification available to retry.");
            }
        }
    }
}
