package io.github.mattg8892.dailyhud;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.provider.CalendarContract;

import java.lang.reflect.Method;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Battery levels and upcoming calendar events, read on the phone. */
final class PhoneInfo {

    private PhoneInfo() {}

    static int phoneBattery(Context context) {
        try {
            BatteryManager bm = (BatteryManager) context.getSystemService(Context.BATTERY_SERVICE);
            return bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        } catch (RuntimeException e) {
            return -1;
        }
    }

    static boolean has(Context context, String permission) {
        return context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean canReadBluetooth(Context context) {
        return Build.VERSION.SDK_INT < 31 || has(context, Manifest.permission.BLUETOOTH_CONNECT);
    }

    /**
     * The glasses' battery, if Android knows it. Android only shows this for some Bluetooth
     * devices, and the way to read it is not an official one, so this returns -1 when it can't.
     */
    private static long glassesAt;
    private static int glassesLast = -1;
    private static long eventsAt;
    private static List<String> eventsLast = new ArrayList<>();

    /** Read at most once a minute: the glasses ask every couple of seconds. */
    static synchronized int glassesBattery(Context context) {
        long now = System.currentTimeMillis();
        if (now - glassesAt > 60_000) {
            glassesAt = now;
            glassesLast = readGlassesBattery(context);
        }
        return glassesLast;
    }

    static synchronized List<String> events(Context context) {
        long now = System.currentTimeMillis();
        if (now - eventsAt > 60_000 || (eventsLast.isEmpty() && now - eventsAt > 5_000)) {
            eventsAt = now;
            eventsLast = readEvents(context);
        }
        return eventsLast;
    }

    private static int readGlassesBattery(Context context) {
        if (!canReadBluetooth(context)) return -1;
        try {
            BluetoothManager manager = (BluetoothManager) context.getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
            if (adapter == null) return -1;
            Set<BluetoothDevice> bonded = adapter.getBondedDevices();
            if (bonded == null) return -1;
            Method level = BluetoothDevice.class.getMethod("getBatteryLevel");
            for (BluetoothDevice device : bonded) {
                String name = device.getName();
                if (name == null) continue;
                String lower = name.toLowerCase(Locale.US);
                if (!lower.contains("rayneo") && !lower.contains("ray neo") && !lower.matches(".*\\bio\\b.*")) continue;
                Object value = level.invoke(device);
                if (value instanceof Integer && (Integer) value >= 0) return (Integer) value;
            }
        } catch (Exception | Error ignored) {
            // Not available on this phone.
        }
        return -1;
    }

    static boolean canReadCalendar(Context context) {
        return has(context, Manifest.permission.READ_CALENDAR);
    }

    /** Events from an hour ago through tomorrow night, soonest first, as short lines. */
    private static List<String> readEvents(Context context) {
        List<String> out = new ArrayList<>();
        if (!canReadCalendar(context)) return out;
        long now = System.currentTimeMillis();
        Calendar end = Calendar.getInstance();
        end.add(Calendar.DAY_OF_YEAR, 1);
        end.set(Calendar.HOUR_OF_DAY, 23);
        end.set(Calendar.MINUTE, 59);
        Calendar today = Calendar.getInstance();
        Uri.Builder uri = CalendarContract.Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(uri, now - 60 * 60 * 1000);
        ContentUris.appendId(uri, end.getTimeInMillis());
        String[] cols = {CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN,
                CalendarContract.Instances.END, CalendarContract.Instances.ALL_DAY};
        try (Cursor c = context.getContentResolver().query(uri.build(), cols, null, null, CalendarContract.Instances.BEGIN + " ASC")) {
            SimpleDateFormat time = new SimpleDateFormat("h:mm a", Locale.US);
            while (c != null && c.moveToNext() && out.size() < 8) {
                String title = c.getString(0);
                long begin = c.getLong(1);
                long finish = c.getLong(2);
                boolean allDay = c.getInt(3) != 0;
                if (title == null || title.trim().isEmpty()) title = "(no title)";
                if (!allDay && finish < now) continue;                 // already over
                Calendar day = Calendar.getInstance();
                day.setTimeInMillis(begin);
                boolean isToday = day.get(Calendar.DAY_OF_YEAR) == today.get(Calendar.DAY_OF_YEAR);
                if (allDay && !isToday && begin < now) continue;       // yesterday's all-day event
                String when = allDay ? "All day" : time.format(new Date(begin));
                out.add((isToday ? "" : "Tomorrow ") + when + "  " + title.trim());
            }
        } catch (RuntimeException ignored) {
            // No calendar on this phone, or access was taken away.
        }
        return out;
    }
}
