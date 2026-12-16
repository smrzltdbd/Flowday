package com.flowday.app;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;

import java.util.HashSet;
import java.util.Set;

/** Capacitor bridge for app-owned Android alarm, reminder, and action diagnostics. */
@CapacitorPlugin(name = "FlowdayBackgroundNotifications")
public class FlowdayBackgroundNotificationsPlugin extends Plugin {
    @PluginMethod
    public void syncTaskReminders(PluginCall call) {
        try {
            JSArray notifications = call.getArray("notifications");
            int scheduled = FlowdayTaskReminderScheduler.syncTaskReminders(getContext(), notifications);
            call.resolve(new JSObject()
                .put("scheduled", scheduled)
                .put("status", "scheduled"));
        } catch (Exception exception) {
            call.reject("Could not sync Android reminders.", exception);
        }
    }

    @PluginMethod
    public void ensureNotificationChannels(PluginCall call) {
        try {
            call.resolve(new JSObject(FlowdayTaskReminderScheduler.ensureNotificationChannels(getContext()).toString()));
        } catch (Exception exception) {
            call.reject("Could not prepare FlowDay notification channels.", exception);
        }
    }

    @PluginMethod
    public void getReminderDiagnostics(PluginCall call) {
        try {
            call.resolve(new JSObject(FlowdayTaskReminderScheduler.getReminderDiagnostics(getContext()).toString()));
        } catch (Exception exception) {
            call.reject("Could not inspect the FlowDay reminder queue.", exception);
        }
    }

    @PluginMethod
    public void getPendingTaskCompletions(PluginCall call) {
        try {
            JSONArray completions = FlowdayTaskReminderScheduler.getPendingTaskCompletions(getContext());
            JSArray output = new JSArray(completions.toString());
            call.resolve(new JSObject().put("completions", output));
        } catch (JSONException exception) {
            call.reject("Could not read pending task confirmations.", exception);
        }
    }

    @PluginMethod
    public void acknowledgeTaskCompletions(PluginCall call) {
        try {
            JSArray values = call.getArray("eventIds");
            Set<String> eventIds = new HashSet<>();
            if (values != null) {
                for (int index = 0; index < values.length(); index++) {
                    String eventId = values.optString(index, "").trim();
                    if (!eventId.isEmpty()) eventIds.add(eventId);
                }
            }
            int acknowledged = FlowdayTaskReminderScheduler.acknowledgeTaskCompletions(getContext(), eventIds);
            call.resolve(new JSObject().put("acknowledged", acknowledged));
        } catch (Exception exception) {
            call.reject("Could not acknowledge saved task confirmations.", exception);
        }
    }

    @PluginMethod
    public void startHighPriorityAlert(PluginCall call) {
        int id = call.getInt("id", -1);
        String eventId = call.getString("eventId", "");
        String type = call.getString("type", "task");
        String taskId = call.getString("taskId", "");
        String taskDate = call.getString("taskDate", "");
        String scheduledTime = call.getString("scheduledTime", "");
        String title = call.getString("title", "FlowDay high-priority reminder");
        String body = call.getString("body", "High-priority reminder");
        String channelId = call.getString("channelId", "flowday_high_sound_vibrate_v1");
        long dueAt = call.getLong("dueAt", System.currentTimeMillis());
        boolean testOnly = call.getBoolean("testOnly", false);
        boolean started = FlowdayHighPriorityAlarmService.start(
            getContext(), id, eventId, type, taskId, taskDate, scheduledTime,
            title, body, channelId, dueAt, testOnly
        );
        call.resolve(new JSObject()
            .put("started", started)
            .put("status", started ? "scheduled" : "fallback"));
    }

    @PluginMethod
    public void stopHighPriorityAlert(PluginCall call) {
        String eventId = call.getString("eventId", "");
        boolean stopped = FlowdayHighPriorityAlarmService.stop(getContext(), eventId);
        call.resolve(new JSObject().put("stopped", stopped));
    }

    @PluginMethod
    public void scheduleTestTaskReminder(PluginCall call) {
        int id = call.getInt("id", -1);
        String taskId = call.getString("taskId", "__flowday_test__");
        String taskDate = call.getString("taskDate", "");
        String scheduledTime = call.getString("scheduledTime", "");
        String title = call.getString("title", "FlowDay confirm-action test");
        String body = call.getString("body", "Priority High · Test only");
        String priority = call.getString("priority", "high");
        String channelId = call.getString("channelId", "");
        long delayMs = call.getLong("delayMs", 5000L);

        int scheduled = FlowdayTaskReminderScheduler.scheduleTestTaskReminder(
            getContext(), id, taskId, taskDate, scheduledTime, title, body,
            priority, channelId, delayMs
        );
        call.resolve(new JSObject()
            .put("scheduled", scheduled)
            .put("status", scheduled > 0 ? "scheduled" : "fallback"));
    }
}
