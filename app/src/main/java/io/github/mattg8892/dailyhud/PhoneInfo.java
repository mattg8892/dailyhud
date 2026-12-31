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
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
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
    private static List<Agenda.Event> eventsLast = new ArrayList<>();

    /** Read at most once a minute: the glasses ask every couple of seconds. */
    static synchronized int glassesBattery(Context context) {
        long now = System.currentTimeMillis();
        if (now - glassesAt > 60_000) {
            glassesAt = now;
            glassesLast = readGlassesBattery(context);
        }
        return glassesLast;
    }

    /** The calendar lines for today (0) or tomorrow (1). The calendar itself is read at most once a minute. */
    static synchronized List<String> events(Context context, int daysAhead) {
        long now = System.currentTimeMillis();
        if (now - eventsAt > 60_000 || (eventsLast.isEmpty() && now - eventsAt > 5_000)) {
            eventsAt = now;
            eventsLast = readEvents(context);
        }
        return Agenda.day(eventsLast, LocalDate.now().plusDays(daysAhead), now, ZoneId.systemDefault());
    }

    /** Something was added: read the calendar again next time. */
    static synchronized void forgetEvents() { eventsAt = 0; }

    /** Both days in one list, for Claude. */
    static List<String> events(Context context) {
        List<String> out = new ArrayList<>(events(context, 0));
        for (String line : events(context, 1)) out.add("Tomorrow " + line);
        return out;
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

    /** Every event around today and tomorrow. A day extra on both sides: all-day events are kept in UTC. */
    private static List<Agenda.Event> readEvents(Context context) {
        List<Agenda.Event> out = new ArrayList<>();
        if (!canReadCalendar(context)) return out;
        long day = 24 * 60 * 60_000L;
        long now = System.currentTimeMillis();
        Uri.Builder uri = CalendarContract.Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(uri, now - 2 * day);
        ContentUris.appendId(uri, now + 3 * day);
        String[] cols = {CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN,
                CalendarContract.Instances.END, CalendarContract.Instances.ALL_DAY};
        try (Cursor c = context.getContentResolver().query(uri.build(), cols, null, null, CalendarContract.Instances.BEGIN + " ASC")) {
            while (c != null && c.moveToNext() && out.size() < 300) {
                out.add(new Agenda.Event(c.getString(0), c.getLong(1), c.getLong(2), c.getInt(3) != 0));
            }
        } catch (RuntimeException ignored) {
            // No calendar on this phone, or access was taken away.
        }
        return out;
    }
}
