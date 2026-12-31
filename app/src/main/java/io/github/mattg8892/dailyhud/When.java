package io.github.mattg8892.dailyhud;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** Days and times as Claude gives them: "2027-01-02" or "2027-01-02T08:00", always the phone's own time. */
final class When {

    private When() {}

    static boolean timed(String when) { return when.length() > 10; }

    /** The same moment in the one form that is stored, or null when it makes no sense. */
    static String tidy(String when) {
        String w = when == null ? "" : when.trim();
        try {
            if (w.length() == 10) return LocalDate.parse(w).toString();
            return LocalDateTime.parse(w).withSecond(0).withNano(0).toString();
        } catch (RuntimeException e) {
            return null;
        }
    }

    static boolean past(String when, LocalDateTime now) {
        return timed(when) ? LocalDateTime.parse(when).isBefore(now) : LocalDate.parse(when).isBefore(now.toLocalDate());
    }

    /** "Sat Jan 2, 8:00 AM", with the end when it is not the usual hour, or "Sat Jan 2, all day". */
    static String say(String start, int minutes) {
        DateTimeFormatter day = DateTimeFormatter.ofPattern("EEE MMM d", Locale.US);
        DateTimeFormatter clock = DateTimeFormatter.ofPattern("h:mm a", Locale.US);
        if (!timed(start)) return LocalDate.parse(start).format(day) + ", all day";
        LocalDateTime from = LocalDateTime.parse(start);
        return from.format(day) + ", " + from.format(clock) + (minutes == 60 ? "" : " to " + from.plusMinutes(minutes).format(clock));
    }
}
