package com.flowday.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.CalendarContract;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Permission-gated, one-way FlowDay -> Android CalendarContract synchronization. */
@CapacitorPlugin(
    name = "FlowdayCalendar",
    permissions = @Permission(
        strings = { Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR },
        alias = FlowdayCalendarPlugin.CALENDAR_ALIAS
    )
)
public class FlowdayCalendarPlugin extends Plugin {
    private static final String TAG = "FlowDayCalendar";
    public static final String CALENDAR_ALIAS = "calendar";
    private static final String PREFS_NAME = "flowday_device_calendar";
    private static final String KEY_EVENT_MAP = "flowday_event_map_v1";
    private static final long DEFAULT_EVENT_DURATION_MS = 30L * 60L * 1000L;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void getCalendarStatus(PluginCall call) {
        Context context = resolveContext();
        if (context == null) {
            call.reject("FlowDay context is unavailable.");
            return;
        }
        call.resolve(calendarStatus(context));
    }

    @PluginMethod
    public void requestCalendarAccess(PluginCall call) {
        Context context = resolveContext();
        if (context == null) {
            call.reject("FlowDay context is unavailable.");
            return;
        }
        if (hasCalendarAccess(context)) {
            call.resolve(calendarStatus(context));
            return;
        }
        requestPermissionForAlias(CALENDAR_ALIAS, call, "calendarPermissionCallback");
    }

    @PermissionCallback
    private void calendarPermissionCallback(PluginCall call) {
        Context context = resolveContext();
        if (context == null) {
            call.reject("FlowDay context is unavailable.");
            return;
        }
        call.resolve(calendarStatus(context));
    }

    @PluginMethod
    public void syncItems(PluginCall call) {
        Context appContext = resolveContext();
        if (appContext == null) {
            call.reject("FlowDay context is unavailable.");
            return;
        }
        JSArray source = call.getArray("items");
        final JSArray items = source == null ? new JSArray() : source;
        worker.execute(() -> {
            try {
                JSObject result = syncCalendarItems(appContext, items);
                call.resolve(result);
            } catch (Exception exception) {
                Log.e(TAG, "Calendar sync failed", exception);
                call.reject("FlowDay could not sync the device calendar.", exception);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
        super.handleOnDestroy();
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

    private boolean hasCalendarAccess(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return true;
        }
        return context.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED
            && context.checkSelfPermission(Manifest.permission.WRITE_CALENDAR) == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject calendarStatus(Context context) {
        if (!hasCalendarAccess(context)) {
            PermissionState state = getPermissionState(CALENDAR_ALIAS);
            String status = state == PermissionState.DENIED ? "denied" : "needs-permission";
            return new JSObject()
                .put("status", status)
                .put("available", true)
                .put("calendarCount", 0)
                .put("writableCalendar", false);
        }
        try {
            CalendarChoice calendar = chooseWritableCalendar(context);
            if (calendar == null) {
                return new JSObject()
                    .put("status", "fallback")
                    .put("available", false)
                    .put("calendarCount", 0)
                    .put("writableCalendar", false)
                    .put("detail", "No writable calendar provider or calendar was found.");
            }
            return new JSObject()
                .put("status", "granted")
                .put("available", true)
                .put("calendarCount", calendar.visibleCalendarCount)
                .put("writableCalendar", true)
                .put("calendarName", calendar.name);
        } catch (SecurityException exception) {
            return new JSObject()
                .put("status", "denied")
                .put("available", true)
                .put("calendarCount", 0)
                .put("writableCalendar", false);
        } catch (Exception exception) {
            Log.w(TAG, "Calendar provider status could not be checked", exception);
            return new JSObject()
                .put("status", "fallback")
                .put("available", false)
                .put("calendarCount", 0)
                .put("writableCalendar", false)
                .put("detail", "The device calendar provider is unavailable.");
        }
    }

    private JSObject syncCalendarItems(Context context, JSArray source) throws Exception {
        if (!hasCalendarAccess(context)) {
            PermissionState state = getPermissionState(CALENDAR_ALIAS);
            return new JSObject().put("status", state == PermissionState.DENIED ? "denied" : "needs-permission");
        }
        CalendarChoice calendar = chooseWritableCalendar(context);
        if (calendar == null) {
            return new JSObject()
                .put("status", "fallback")
                .put("detail", "No writable device calendar is available.");
        }

        SharedPreferences preferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        JSONObject previous;
        try {
            previous = new JSONObject(preferences.getString(KEY_EVENT_MAP, "{}"));
        } catch (JSONException exception) {
            previous = new JSONObject();
        }

        ContentResolver resolver = context.getContentResolver();
        JSONObject next = new JSONObject();
        Set<String> requestedKeys = new HashSet<>();
        int synced = 0;
        int removed = 0;
        boolean partial = false;
        long now = System.currentTimeMillis();

        for (int index = 0; index < source.length(); index++) {
            JSONObject item = source.optJSONObject(index);
            if (item == null) continue;
            String key = item.optString("key", "").trim();
            String title = item.optString("title", "FlowDay item").trim();
            long startAt = item.optLong("startAt", 0L);
            if (key.isEmpty() || title.isEmpty() || startAt <= now || !requestedKeys.add(key)) {
                continue;
            }
            long priorEventId = previous.optLong(key, 0L);
            try {
                ContentValues values = eventValues(context, calendar.id, item, key, title, startAt);
                long eventId = priorEventId;
                if (eventId > 0L) {
                    Uri eventUri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId);
                    int updated = resolver.update(eventUri, values, null, null);
                    if (updated == 0) {
                        eventId = 0L;
                    }
                }
                if (eventId <= 0L) {
                    Uri inserted = resolver.insert(CalendarContract.Events.CONTENT_URI, values);
                    if (inserted == null || inserted.getLastPathSegment() == null) {
                        partial = true;
                        if (priorEventId > 0L) next.put(key, priorEventId);
                        continue;
                    }
                    eventId = Long.parseLong(inserted.getLastPathSegment());
                }
                next.put(key, eventId);
                synced++;
            } catch (Exception exception) {
                partial = true;
                if (priorEventId > 0L) next.put(key, priorEventId);
                Log.w(TAG, "Could not sync calendar item " + key, exception);
            }
        }

        // Delete only events whose IDs were stored by FlowDay, never unrelated calendar data.
        Iterator<String> keys = previous.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (key == null || requestedKeys.contains(key)) continue;
            long eventId = previous.optLong(key, 0L);
            if (eventId <= 0L) continue;
            try {
                Uri eventUri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId);
                resolver.delete(eventUri, null, null);
                removed++;
            } catch (Exception exception) {
                partial = true;
                next.put(key, eventId);
                Log.w(TAG, "Could not remove stale FlowDay calendar item " + key, exception);
            }
        }

        if (!preferences.edit().putString(KEY_EVENT_MAP, next.toString()).commit()) {
            partial = true;
            Log.e(TAG, "Could not persist FlowDay calendar event IDs");
        }
        String detail = partial
            ? "Calendar sync completed with some items needing a retry."
            : synced + " upcoming FlowDay item" + (synced == 1 ? "" : "s") + " synced to " + calendar.name + ".";
        return new JSObject()
            .put("status", "synced")
            .put("synced", synced)
            .put("removed", removed)
            .put("partial", partial)
            .put("calendarName", calendar.name)
            .put("detail", detail);
    }

    private ContentValues eventValues(
        Context context,
        long calendarId,
        JSONObject item,
        String key,
        String title,
        long startAt
    ) {
        String description = item.optString("description", "").trim();
        if (!description.isEmpty()) description += "\n";
        description += "Synced from FlowDay · 30-minute default length.";
        if (description.length() > 2000) description = description.substring(0, 2000);
        String zone = item.optString("timeZone", "").trim();
        if (zone.isEmpty()) zone = TimeZone.getDefault().getID();

        ContentValues values = new ContentValues();
        values.put(CalendarContract.Events.CALENDAR_ID, calendarId);
        values.put(CalendarContract.Events.TITLE, title.substring(0, Math.min(title.length(), 180)));
        values.put(CalendarContract.Events.DTSTART, startAt);
        values.put(CalendarContract.Events.DTEND, startAt + DEFAULT_EVENT_DURATION_MS);
        values.put(CalendarContract.Events.EVENT_TIMEZONE, zone);
        values.put(CalendarContract.Events.DESCRIPTION, description);
        values.put(CalendarContract.Events.ALL_DAY, 0);
        values.put(CalendarContract.Events.AVAILABILITY, CalendarContract.Events.AVAILABILITY_BUSY);
        values.put(CalendarContract.Events.CUSTOM_APP_PACKAGE, context.getPackageName());
        values.put(CalendarContract.Events.CUSTOM_APP_URI, "flowday://event/" + Uri.encode(key));
        return values;
    }

    private CalendarChoice chooseWritableCalendar(Context context) {
        String[] projection = {
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
            CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
            CalendarContract.Calendars.VISIBLE,
            CalendarContract.Calendars.IS_PRIMARY,
        };
        String sortOrder = CalendarContract.Calendars.IS_PRIMARY + " DESC, "
            + CalendarContract.Calendars.CALENDAR_DISPLAY_NAME + " COLLATE NOCASE ASC";
        Cursor cursor = null;
        try {
            cursor = context.getContentResolver().query(
                CalendarContract.Calendars.CONTENT_URI,
                projection,
                null,
                null,
                sortOrder
            );
            if (cursor == null) return null;
            int idColumn = cursor.getColumnIndex(CalendarContract.Calendars._ID);
            int nameColumn = cursor.getColumnIndex(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME);
            int accessColumn = cursor.getColumnIndex(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL);
            int visibleColumn = cursor.getColumnIndex(CalendarContract.Calendars.VISIBLE);
            int primaryColumn = cursor.getColumnIndex(CalendarContract.Calendars.IS_PRIMARY);
            if (idColumn < 0 || accessColumn < 0) return null;

            CalendarChoice selected = null;
            int visibleCount = 0;
            while (cursor.moveToNext()) {
                int visible = visibleColumn < 0 ? 1 : cursor.getInt(visibleColumn);
                if (visible != 0) visibleCount++;
                int access = cursor.getInt(accessColumn);
                if (visible == 0 || access < 500) continue; // Contributor or owner calendars only.
                boolean primary = primaryColumn >= 0 && cursor.getInt(primaryColumn) != 0;
                String name = nameColumn >= 0 ? cursor.getString(nameColumn) : null;
                CalendarChoice candidate = new CalendarChoice(cursor.getLong(idColumn), name, primary);
                candidate.visibleCalendarCount = visibleCount;
                if (selected == null || (candidate.primary && !selected.primary)) {
                    selected = candidate;
                }
            }
            if (selected != null) selected.visibleCalendarCount = visibleCount;
            return selected;
        } finally {
            if (cursor != null) cursor.close();
        }
    }

    private static final class CalendarChoice {
        final long id;
        final String name;
        final boolean primary;
        int visibleCalendarCount;

        CalendarChoice(long id, String name, boolean primary) {
            this.id = id;
            this.name = name == null || name.trim().isEmpty() ? "Device calendar" : name.trim();
            this.primary = primary;
        }
    }
}