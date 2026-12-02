package app.shengchen.calendar;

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
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

final class ReminderScheduler {
    static final String ACTION_REMINDER = "app.shengchen.calendar.SHOW_BIRTHDAY_REMINDER";
    private static final String TAG = "BirthdayReminders";
    private static final String CHANNEL = "birthday_reminders";
    private static final String ENABLED = "enabled";
    private static final String DAYS = "days";
    private static final String TODAY = "today";
    private static final String SCHEDULE = "schedule";
    private static final String DELIVERED = "delivered";
    private static final int DEFAULT_DAYS = 3;
    private static final int MAX_DAYS = 365;
    private static final int HOUR = 9;

    private ReminderScheduler() {}

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("birthday_reminders", Context.MODE_PRIVATE);
    }

    static void createChannel(Context context) {
        NotificationChannel channel = new NotificationChannel(CHANNEL, "生日提醒", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("生日当天和提前提醒");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    static boolean canNotify(Context context) {
        if (Build.VERSION.SDK_INT >= 33
            && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = notifications.getNotificationChannel(CHANNEL);
        return notifications.areNotificationsEnabled()
            && (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }

    static synchronized String getSettings(Context context) {
        SharedPreferences prefs = preferences(context);
        try {
            return new JSONObject().put(ENABLED, prefs.getBoolean(ENABLED, false))
                .put(DAYS, prefs.getInt(DAYS, DEFAULT_DAYS))
                .put(TODAY, prefs.getBoolean(TODAY, true))
                .put("permission", canNotify(context)).toString();
        } catch (JSONException impossible) {
            throw new AssertionError(impossible);
        }
    }

    static synchronized boolean setSettings(Context context, boolean enabled, int days, boolean today) {
        if (!preferences(context).edit().putBoolean(ENABLED, enabled)
            .putInt(DAYS, Math.max(0, Math.min(days, MAX_DAYS))).putBoolean(TODAY, today).commit()) {
            Log.e(TAG, "Could not save reminder settings");
            return false;
        }
        reconcile(context);
        return true;
    }

    static synchronized boolean replaceSchedule(Context context, String json) {
        if (json == null) return false;
        SharedPreferences prefs = preferences(context);
        List<Reminder> reminders;
        try {
            reminders = parseSchedule(json, prefs.getInt(DAYS, DEFAULT_DAYS));
        } catch (JSONException | DateTimeParseException invalid) {
            // Keep the previous schedule if the new payload is malformed.
            Log.w(TAG, "Invalid reminder schedule");
            return false;
        }
        JSONArray schedule = new JSONArray();
        Set<String> seen = new HashSet<>();
        LocalDate today = LocalDate.now();
        try {
            for (Reminder reminder : reminders) {
                if (reminder.date.isBefore(today) || !seen.add(reminder.key)) continue;
                schedule.put(new JSONObject().put("date", reminder.date.toString()).put("name", reminder.name)
                    .put("id", reminder.id).put(TODAY, reminder.today).put(DAYS, reminder.days));
            }
        } catch (JSONException impossible) {
            throw new AssertionError(impossible);
        }
        String encoded = schedule.toString();
        if (!encoded.equals(prefs.getString(SCHEDULE, "[]")) && !prefs.edit().putString(SCHEDULE, encoded).commit()) {
            Log.e(TAG, "Could not save reminder schedule");
            return false;
        }
        reconcile(context);
        return true;
    }

    // Rebuild the one pending alarm from durable local dates, using the device's current time zone.
    static synchronized void reconcile(Context context) {
        SharedPreferences prefs = preferences(context);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent alarm = PendingIntent.getBroadcast(context, 0,
            new Intent(context, ReminderReceiver.class).setAction(ACTION_REMINDER), PendingIntent.FLAG_IMMUTABLE);
        if (!prefs.getBoolean(ENABLED, false) || !canNotify(context)) {
            alarms.cancel(alarm);
            return;
        }

        int days = prefs.getInt(DAYS, DEFAULT_DAYS);
        boolean remindToday = prefs.getBoolean(TODAY, true);
        List<Reminder> reminders;
        try {
            reminders = parseSchedule(prefs.getString(SCHEDULE, "[]"), days);
        } catch (JSONException | DateTimeParseException invalid) {
            Log.e(TAG, "Stored reminder schedule is invalid");
            alarms.cancel(alarm);
            return;
        }

        ZoneId zone = ZoneId.systemDefault();
        ZonedDateTime now = ZonedDateTime.now(zone);
        LocalDate today = now.toLocalDate();
        long nowMillis = now.toInstant().toEpochMilli();
        Set<String> delivered = new HashSet<>(prefs.getStringSet(DELIVERED, java.util.Collections.emptySet()));
        List<Reminder> due = new ArrayList<>();
        long nextAlarm = Long.MAX_VALUE;
        for (Reminder reminder : reminders) {
            if (reminder.date.isBefore(today) || delivered.contains(reminder.key)) continue;
            if (reminder.today ? !remindToday : days == 0 || reminder.days != days) continue;
            long trigger = reminder.date.atTime(HOUR, 0).atZone(zone).toInstant().toEpochMilli();
            if (trigger <= nowMillis) {
                due.add(reminder);
            } else {
                nextAlarm = Math.min(nextAlarm, trigger);
            }
        }

        if (!due.isEmpty() && postNotification(context, today, due)) {
            for (Reminder reminder : due) delivered.add(reminder.key);
            // Keep recent keys so clock and zone changes do not resend the same reminders.
            String cutoff = today.minusDays(7).toString();
            delivered.removeIf(key -> key.compareTo(cutoff) < 0);
            if (!prefs.edit().putStringSet(DELIVERED, delivered).commit()) {
                Log.e(TAG, "Could not save delivered reminders");
            }
        }
        if (nextAlarm == Long.MAX_VALUE) {
            alarms.cancel(alarm);
        } else {
            // This is inexact and needs no special alarm permission. Android may deliver later.
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextAlarm, alarm);
        }
    }

    private static boolean postNotification(Context context, LocalDate date, List<Reminder> due) {
        // A permission or channel setting may have changed while building the due list.
        if (!canNotify(context)) return false;
        PendingIntent openCalendar = PendingIntent.getActivity(context, 0,
            new Intent(context, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE);
        String title = due.get(0).today ? "生日提醒 · 今天" : "生日提醒 · 提前";
        Notification.Builder builder = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(title).setContentText(due.get(0).message())
            .setCategory(Notification.CATEGORY_REMINDER).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(openCalendar).setAutoCancel(true);
        if (due.size() > 1) {
            Notification.InboxStyle inbox = new Notification.InboxStyle();
            int shown = Math.min(due.size(), 5);
            for (int i = 0; i < shown; i++) inbox.addLine(due.get(i).message());
            if (due.size() > shown) inbox.setSummaryText("另有 " + (due.size() - shown) + " 条提醒");
            builder.setContentTitle("生日提醒").setContentText("有 " + due.size() + " 条生日提醒").setStyle(inbox);
        } else {
            builder.setStyle(new Notification.BigTextStyle().bigText(due.get(0).message()));
        }
        try {
            context.getSystemService(NotificationManager.class).notify(date.toString(), 1, builder.build());
            return true;
        } catch (SecurityException denied) {
            return false;
        }
    }

    private static List<Reminder> parseSchedule(String json, int defaultDays) throws JSONException {
        JSONArray schedule = new JSONArray(json);
        List<Reminder> reminders = new ArrayList<>(schedule.length());
        for (int i = 0; i < schedule.length(); i++) {
            JSONObject entry = schedule.getJSONObject(i);
            Object date = entry.get("date");
            Object name = entry.get("name");
            Object today = entry.get(TODAY);
            if (!(date instanceof String) || !((String) date).matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")
                || !(name instanceof String) || ((String) name).trim().isEmpty() || !(today instanceof Boolean)) {
                throw new JSONException("Invalid reminder entry");
            }
            int days = (Boolean) today ? 0 : entry.optInt(DAYS, defaultDays);
            if (days < 0 || days > MAX_DAYS) throw new JSONException("Invalid lead time");
            reminders.add(new Reminder(LocalDate.parse((String) date), ((String) name).trim(),
                entry.optString("id", ""), (Boolean) today, days));
        }
        return reminders;
    }

    private static final class Reminder {
        final LocalDate date;
        final String name;
        final String id;
        final boolean today;
        final int days;
        final String key;

        Reminder(LocalDate date, String name, String id, boolean today, int days) {
            this.date = date;
            this.name = name;
            this.id = id;
            this.today = today;
            this.days = days;
            key = date + (today ? "|today|" : "|advance|" + days + "|") + (id.isEmpty() ? "name|" + name : "id|" + id);
        }

        String message() {
            return today ? "今天是" + name + "的生日" : "还有 " + days + " 天就是" + name + "的生日";
        }
    }
}
