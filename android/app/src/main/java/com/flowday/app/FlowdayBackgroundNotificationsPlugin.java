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

/** Capacitor bridge for scheduling native background-action task reminders. */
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
            call.reject("Could not sync Android task reminders.", exception);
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
