package io.github.mattg8892.dailyhud;

import java.util.ArrayList;
import java.util.List;

/** Small map sums: distances, thinning a line out, and packing it into a short string. */
final class Geo {

    static final double M_PER_DEG = 111_320;

    private Geo() {}

    /** Meters east and north of a place. Good to well under a meter over a few miles. */
    static double[] flat(double lat, double lon, double lat0, double lon0) {
        return new double[] {(lon - lon0) * M_PER_DEG * Math.cos(Math.toRadians(lat0)), (lat - lat0) * M_PER_DEG};
    }

    /** A rough spot in words for Claude, or "" when there is none, or only an old one. Rounded again here, to be sure. */
    static String rough(double lat, double lon, long at, long now) {
        double hours = (now - at) / 3_600_000.0;
        if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180) || hours > 12 || hours < -1) return "";
        return String.format(java.util.Locale.US, "Near latitude %.1f, longitude %.1f (within about 7 miles)", lat, lon) + (hours >= 1 ? ", as of about " + Math.round(hours) + (Math.round(hours) == 1 ? " hour ago" : " hours ago") : "");
    }

    static double meters(double lat1, double lon1, double lat2, double lon2) {
        double[] p = flat(lat2, lon2, (lat1 + lat2) / 2, lon1);
        return Math.hypot(p[0], (lat2 - lat1) * M_PER_DEG);
    }

    /**
     * Which points of a line to keep so that it never strays more than `off` from the original.
     * Points marked in `must` always stay. Works in the units of x and y.
     */
    static boolean[] thin(double[] x, double[] y, double off, boolean[] must) {
        int n = x.length;
        boolean[] keep = new boolean[n];
        if (n == 0) return keep;
        keep[0] = keep[n - 1] = true;
        if (must != null) for (int i = 0; i < n; i++) keep[i] |= must[i];
        List<int[]> work = new ArrayList<>();
        int from = 0;
        for (int i = 1; i < n; i++) if (keep[i]) { work.add(new int[] {from, i}); from = i; }
        while (!work.isEmpty()) {
            int[] w = work.remove(work.size() - 1);
            int at = -1;
            double worst = off;
            for (int i = w[0] + 1; i < w[1]; i++) {
                double d = away(x[i], y[i], x[w[0]], y[w[0]], x[w[1]], y[w[1]]);
                if (d > worst) { worst = d; at = i; }
            }
            if (at < 0) continue;
            keep[at] = true;
            work.add(new int[] {w[0], at});
            work.add(new int[] {at, w[1]});
        }
        return keep;
    }

    /** How far a point is from a piece of line. */
    static double away(double px, double py, double ax, double ay, double bx, double by) {
        double dx = bx - ax;
        double dy = by - ay;
        double len = dx * dx + dy * dy;
        double t = len == 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
        return Math.hypot(px - ax - t * dx, py - ay - t * dy);
    }

    /** The common "encoded polyline" format, five decimals (about a yard). */
    static String pack(List<double[]> latLon) {
        StringBuilder sb = new StringBuilder();
        long a = 0;
        long b = 0;
        for (double[] p : latLon) {
            long x = Math.round(p[0] * 1e5);
            long y = Math.round(p[1] * 1e5);
            put(sb, x - a);
            put(sb, y - b);
            a = x;
            b = y;
        }
        return sb.toString();
    }

    private static void put(StringBuilder sb, long v) {
        long n = v < 0 ? ~(v << 1) : v << 1;
        while (n >= 0x20) { sb.append((char) ((0x20 | (n & 0x1f)) + 63)); n >>= 5; }
        sb.append((char) (n + 63));
    }
}
