package io.github.mattg8892.dailyhud;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Sorts calendar events into today and tomorrow, as short lines ("3:00 PM  Dentist"). */
final class Agenda {

    static final class Event {
        final String title;
        final long begin;
        final long end;
        final boolean allDay;
        Event(String title, long begin, long end, boolean allDay) {
            this.title = title == null || title.trim().isEmpty() ? "(no title)" : title.trim();
            this.begin = begin;
            this.end = end;
            this.allDay = allDay;
        }
    }

    static final int MAX = 12;

    private Agenda() {}

    /** One day's lines: all-day events first, then by time. On today, what is already over is left out. */
    static List<String> day(List<Event> events, LocalDate day, long now, ZoneId zone) {
        List<Event> hits = new ArrayList<>();
        for (Event e : events) {
            if (e.allDay) {
                // Android stores all-day events as midnight to midnight in UTC, whatever the phone's time zone.
                LocalDate from = Instant.ofEpochMilli(e.begin).atZone(ZoneOffset.UTC).toLocalDate();
                LocalDate until = Instant.ofEpochMilli(e.end).atZone(ZoneOffset.UTC).toLocalDate();
                if (!day.isBefore(from) && (day.isBefore(until) || day.equals(from))) hits.add(e);
            } else {
                long start = day.atStartOfDay(zone).toInstant().toEpochMilli();
                long stop = day.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli();
                boolean onDay = e.begin >= start && e.begin < stop || e.begin < start && e.end > start;
                if (onDay && Math.max(e.end, e.begin + 1) > now) hits.add(e);
            }
        }
        hits.sort((a, b) -> a.allDay != b.allDay ? (a.allDay ? -1 : 1) : Long.compare(a.begin, b.begin));
        List<String> out = new ArrayList<>();
        DateTimeFormatter clock = DateTimeFormatter.ofPattern("h:mm a", Locale.US);
        for (Event e : hits) {
            if (out.size() >= MAX) break;
            LocalDate began = Instant.ofEpochMilli(e.begin).atZone(zone).toLocalDate();
            LocalTime at = Instant.ofEpochMilli(e.begin).atZone(zone).toLocalTime();
            out.add((e.allDay ? "All day" : began.isBefore(day) ? "Ongoing" : at.format(clock)) + "  " + e.title);
        }
        return out;
    }
}
