package com.flowday.app;

import android.Manifest;
import android.app.ActivityManager;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "FlowdaySettings")
public class FlowdaySettingsPlugin extends Plugin {
    @PluginMethod
    public void getSystemStatus(PluginCall call) {
        Context context = resolveContext();
        if (context == null) {
            call.reject("FlowDay context is unavailable.");
            return;
        }
        try {
            NotificationManager notifications = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            ActivityManager activity = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);

            boolean notificationEnabled = notifications != null && notifications.areNotificationsEnabled();
            boolean postPermissionGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
            boolean exactAlarmAllowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                || (alarms != null && alarms.canScheduleExactAlarms());
            boolean batteryOptimizationIgnored = Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                || (power != null && power.isIgnoringBatteryOptimizations(context.getPackageName()));
            boolean backgroundRestricted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                && activity != null && activity.isBackgroundRestricted();

            JSObject result = new JSObject();
            result.put("sdkInt", Build.VERSION.SDK_INT);
            result.put("notificationsEnabled", notificationEnabled);
            result.put("postNotificationsGranted", postPermissionGranted);
            result.put("exactAlarmAllowed", exactAlarmAllowed);
            result.put("batteryOptimizationIgnored", batteryOptimizationIgnored);
            result.put("backgroundRestricted", backgroundRestricted);
            call.resolve(result);
        } catch (Exception exception) {
            call.reject("Could not check FlowDay Android notification settings.", exception);
        }
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Context context = resolveContext();
        if (context == null) {
            call.reject("FlowDay context is unavailable.");
            return;
        }
        String section = call.getString("section", "app");
        Intent intent;

        if ("notifications".equals(section) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
            intent.putExtra("app_package", context.getPackageName());
            intent.putExtra("app_uid", context.getApplicationInfo().uid);
        } else if ("battery".equals(section) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + context.getPackageName()));
            if (intent.resolveActivity(context.getPackageManager()) == null) {
                intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            }
        } else if ("exactAlarms".equals(section) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
            intent.setData(Uri.parse("package:" + context.getPackageName()));
        } else {
            intent = appDetailsIntent(context);
        }

        try {
            if (intent.resolveActivity(context.getPackageManager()) == null) {
                intent = appDetailsIntent(context);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            call.resolve(new JSObject().put("status", "opened"));
        } catch (Exception exception) {
            call.reject("Unable to open Android settings.", exception);
        }
    }

    private Context resolveContext() {
        Context ctx = getContext();
        if (ctx != null) {
            return ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx;
        }
        if (getActivity() != null) {
            return getActivity().getApplicationContext();
        }
        return null;
    }

    private Intent appDetailsIntent(Context context) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.parse("package:" + context.getPackageName()));
        return intent;
    }
}