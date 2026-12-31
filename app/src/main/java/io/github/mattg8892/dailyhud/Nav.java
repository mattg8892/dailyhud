package io.github.mattg8892.dailyhud;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The next turn, as Google Maps words it in its own navigation notification. It is kept only while
 * that notification is up, and goes to the glasses and nowhere else.
 */
final class Nav {

    static final class Step {
        final String distance;    // "500 ft", or "" when Maps gives none
        final String turn;        // "Turn right onto Green Bay Rd"
        final String arrive;      // "12 min · 3.4 mi · 10:45 AM", as Maps writes it
        final String arrow;       // which arrow to draw, or "" when the words do not say
        final String road;        // "Green Bay Rd", or the whole instruction when no road is named
        Step(String distance, String turn, String arrive) {
            this.distance = distance;
            this.turn = turn;
            this.arrive = arrive;
            this.arrow = arrowFor(turn);
            this.road = roadIn(turn);
        }
        boolean same(Step o) { return o != null && distance.equals(o.distance) && turn.equals(o.turn) && arrive.equals(o.arrive); }
    }

    private static final Pattern DISTANCE = Pattern.compile("(?i)(?<![\\w.,])(\\d+(?:[.,]\\d+)?(?:\\s*[¼½¾])?|[¼½¾])\\s*(ft|feet|mi|miles?|yd|yards?|m|km|meters?|metres?)\\b\\.?");
    private static final String EDGE = "[\\s\\-–—·•|,:]+";

    private static String key;
    private static Step step;
    private static String raw = "";

    private Nav() {}

    /** Makes a step out of the notification's title, text and small print, whichever way round Maps uses them. */
    static Step parse(String title, String text, String small) {
        String t = flat(title);
        String x = flat(text);
        String s = flat(small);
        String distance = "";
        // The distance to the turn leads the title or the text. One further in is part of the trip total.
        Matcher m = DISTANCE.matcher(t);
        if (m.find() && t.substring(0, m.start()).replaceAll("(?i)\\b(in|for)\\b", "").trim().isEmpty()) {
            distance = m.group().trim();
            t = trim(t.substring(m.end()));
        } else {
            m = DISTANCE.matcher(x);
            if (m.find() && x.substring(0, m.start()).replaceAll("(?i)\\b(in|for)\\b", "").trim().isEmpty()) {
                distance = m.group().trim();
                x = trim(x.substring(m.end()));
            }
        }
        // With no small print, a second line that is only times and totals is the arrival line.
        if (s.isEmpty() && !t.isEmpty() && x.matches("(?i).*\\b(\\d{1,2}:\\d{2}|\\d+\\s*(min|hr|h))\\b.*") ) {
            s = x;
            x = "";
        }
        String turn = t.isEmpty() ? x : x.isEmpty() || t.contains(x) ? t : x.contains(t) ? x : t + ", " + x;
        return new Step(distance, turn, s);
    }

    private static final Pattern LANES = Pattern.compile("(?i)^use (?:the |any |either |both )?.*?\\blanes?\\b(?: to\\b)?\\s*");
    // Where the instruction ends and names begin, so "Right Fork Rd" is not taken for a right turn.
    private static final Pattern NAMES = Pattern.compile("(?i)\\bonto\\b|\\btowards?\\b|\\(|\\bat\\b|\\bfor\\b|\\bon(?! the (?:left|right)\\b)\\b");

    /** The arrow that Maps' words call for. When they do not say which way, there is none: a wrong one is worse. */
    static String arrowFor(String turn) {
        String s = LANES.matcher(turn).replaceFirst("").toLowerCase(java.util.Locale.US);
        if (s.matches(".*\\b(roundabout|traffic circle|rotary)\\b.*")) return "round";
        if (s.matches("(you have |you will )?arriv.*|.*\\bdestination\\b.*")) return "end";
        Matcher names = NAMES.matcher(s);
        if (names.find()) s = s.substring(0, names.start());
        if (s.matches(".*\\bu-?\\s?turn\\b.*")) return s.contains("right") ? "uturn-right" : "uturn-left";
        Matcher side = Pattern.compile("\\b(left|right)\\b").matcher(s);
        if (side.find()) {
            String before = s.substring(0, side.start());
            boolean gentle = before.matches(".*\\b(slight|slightly|keep|stay|bear|merge|exit|ramp|fork)\\b.*");
            return (before.contains("sharp") ? "sharp-" : gentle ? "slight-" : "") + side.group(1);
        }
        return s.matches(".*\\b(continue|straight|head|stay|follow)\\b.*") ? "straight" : "";
    }

    /** The road to turn onto, else what is left of the instruction without the lane advice. */
    static String roadIn(String turn) {
        Matcher exit = Pattern.compile("(?i)\\b(?:roundabout|circle|rotary)\\b.*?\\b(\\d+(?:st|nd|rd|th)) exit\\b").matcher(turn);
        String first = exit.find() ? exit.group(1) + " exit" : "";
        Matcher onto = Pattern.compile("(?i)\\bonto (.+?)\\s*(?:\\(|$)").matcher(turn);
        if (onto.find()) return first.isEmpty() ? onto.group(1).trim() : first + ", " + onto.group(1).trim();
        if (!first.isEmpty()) return first;
        return trim(LANES.matcher(turn).replaceFirst("").replaceAll("\\s*\\(.*$", ""));
    }

    /** Takes in the navigation notification. Returns true when what the glasses show has changed. */
    static synchronized boolean put(String notificationKey, String title, String text, String small, String all) {
        raw = all;
        Step next = parse(title, text, small);
        if (next.distance.isEmpty() && next.turn.isEmpty()) return false;
        boolean changed = !next.same(step);
        key = notificationKey;
        step = next;
        return changed;
    }

    static synchronized Step now() { return step; }
    /** What Maps last sent, word for word, for Setup: its wording changes between versions. */
    static synchronized String raw() { return raw; }

    /** Arrived, or navigation was stopped. */
    static synchronized boolean removed(String notificationKey) {
        if (key == null || !key.equals(notificationKey)) return false;
        return clear();
    }

    static synchronized boolean clear() {
        boolean had = step != null;
        key = null;
        step = null;
        return had;
    }

    static boolean startsWithDistance(String title, String text) { return !parse(title, text, "").distance.isEmpty(); }

    private static String trim(String s) { return s.replaceAll("^" + EDGE, "").replaceAll(EDGE + "$", ""); }
    private static String flat(String s) { return s == null ? "" : s.replaceAll("[\\s\\u00a0\\u202f\\u200e\\u200f]+", " ").trim(); }
}
