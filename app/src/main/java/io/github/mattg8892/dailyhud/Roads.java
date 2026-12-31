package io.github.mattg8892.dailyhud;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The streets around a place, for the mini map. They come from OpenFreeMap, a free map service with no
 * account, as "vector tiles": squares of map with every road in them as a line. Only the roads are read.
 */
final class Roads {

    /** One road inside a tile, in fractions of the tile. rank: 0 motorway … 3 side street. */
    static final class Road {
        final int rank;
        final float[] xy;
        Road(int rank, float[] xy) { this.rank = rank; this.xy = xy; }
    }

    private static final String INDEX = "https://tiles.openfreemap.org/planet";
    private static final int KEEP = 24;
    private static final long INDEX_MS = 12 * 3600_000L;

    private final Web.Get web;
    private String template;
    private long templateAt;
    private final Map<String, List<Road>> tiles = new LinkedHashMap<String, List<Road>>(32, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, List<Road>> e) { return size() > KEEP; }
    };

    Roads(Web.Get web) { this.web = web; }

    /**
     * Roads within `reach` meters: [[rank, x, y, x, y, …], …], in whole meters east and north of the place.
     * `wide` is the zoomed-out view for highways, with the main roads only. `fine` is the smallest detail worth drawing.
     */
    synchronized JSONArray around(double lat, double lon, int reach, boolean wide, double fine) throws Exception {
        int zoom = wide ? 12 : 14;
        double n = 1 << zoom;
        double cx = (lon + 180) / 360 * n;
        double cy = (1 - Math.log(Math.tan(Math.toRadians(lat)) + 1 / Math.cos(Math.toRadians(lat))) / Math.PI) / 2 * n;
        double tile = 40_075_017 * Math.cos(Math.toRadians(lat)) / n;      // meters across one tile here
        double r = reach / tile;
        List<double[]> kept = new ArrayList<>();
        for (int tx = (int) Math.floor(cx - r); tx <= (int) Math.floor(cx + r); tx++) {
            for (int ty = (int) Math.floor(cy - r); ty <= (int) Math.floor(cy + r); ty++) {
                for (Road road : tile(zoom, tx, ty)) {
                    if (wide && road.rank > 2) continue;
                    int m = road.xy.length / 2;
                    double[] x = new double[m];
                    double[] y = new double[m];
                    for (int i = 0; i < m; i++) {
                        x[i] = (tx + road.xy[2 * i] - cx) * tile;
                        y[i] = -(ty + road.xy[2 * i + 1] - cy) * tile;
                    }
                    pieces(road.rank, x, y, reach, fine, kept);
                }
            }
        }
        // The big roads first, so that if there is too much for the glasses it is side streets that go.
        kept.sort((a, b) -> a[0] != b[0] ? Double.compare(a[0], b[0]) : Double.compare(near(a), near(b)));
        JSONArray out = new JSONArray();
        int points = 0;
        for (double[] k : kept) {
            points += k.length / 2;
            if (points > 900) break;
            JSONArray line = new JSONArray();
            line.put((int) k[0]);
            for (int i = 1; i < k.length; i++) line.put((int) Math.round(k[i]));
            out.put(line);
        }
        return out;
    }

    private static double near(double[] k) {
        double best = Double.MAX_VALUE;
        for (int i = 1; i + 1 < k.length; i += 2) best = Math.min(best, Math.hypot(k[i], k[i + 1]));
        return best;
    }

    /** Cuts a road down to the parts in reach, thinned out. */
    private static void pieces(int rank, double[] x, double[] y, double reach, double fine, List<double[]> out) {
        boolean[] keep = Geo.thin(x, y, fine, null);
        List<double[]> run = new ArrayList<>();
        double[] last = null;
        for (int i = 0; i < x.length; i++) {
            if (!keep[i]) continue;
            double[] p = {x[i], y[i]};
            if (last != null) {
                if (Geo.away(0, 0, last[0], last[1], p[0], p[1]) <= reach) {
                    if (run.isEmpty()) run.add(last);
                    run.add(p);
                } else flush(rank, run, out);
            }
            last = p;
        }
        flush(rank, run, out);
    }

    private static void flush(int rank, List<double[]> run, List<double[]> out) {
        if (run.size() > 1) {
            double[] k = new double[1 + run.size() * 2];
            k[0] = rank;
            for (int i = 0; i < run.size(); i++) { k[1 + 2 * i] = run.get(i)[0]; k[2 + 2 * i] = run.get(i)[1]; }
            out.add(k);
        }
        run.clear();
    }

    private List<Road> tile(int z, int x, int y) throws Exception {
        String name = z + "/" + x + "/" + y;
        List<Road> t = tiles.get(name);
        if (t != null) return t;
        long now = System.currentTimeMillis();
        if (template == null || now - templateAt > INDEX_MS) {
            Web.Answer a = web.get(INDEX);
            if (a.status != 200) throw new java.io.IOException("map index " + a.status);
            String s = new JSONObject(new String(a.body, StandardCharsets.UTF_8)).getJSONArray("tiles").getString(0);
            if (!s.startsWith("https://tiles.openfreemap.org/")) throw new java.io.IOException("map index");
            template = s;
            templateAt = now;
        }
        Web.Answer a = web.get(template.replace("{z}", "" + z).replace("{x}", "" + x).replace("{y}", "" + y));
        if (a.status != 200 && a.status != 204 && a.status != 404) { template = null; throw new java.io.IOException("map " + a.status); }
        t = a.status == 200 ? read(a.body) : new ArrayList<>();
        tiles.put(name, t);
        return t;
    }

    // ---- Reading a vector tile ------------------------------------------------------------

    private static int rank(String kind) {
        switch (kind) {
            case "motorway": case "trunk": return 0;
            case "primary": return 1;
            case "secondary": case "tertiary": return 2;
            case "minor": return 3;
            default: return -1;                          // paths, driveways, rails, roads being built
        }
    }

    /** A protobuf message, read one field at a time. */
    private static final class Pb {
        final byte[] b;
        int at;
        final int end;
        int field;
        int wire;
        Pb(byte[] b, int at, int end) { this.b = b; this.at = at; this.end = end; }
        boolean next() { if (at >= end) return false; long k = num(); field = (int) (k >>> 3); wire = (int) (k & 7); return true; }
        long num() {
            long v = 0;
            for (int s = 0; s < 64; s += 7) { byte c = b[at++]; v |= (long) (c & 127) << s; if (c >= 0) return v; }
            throw new IllegalStateException("bad map tile");
        }
        Pb part() { int n = (int) num(); if (n < 0 || at + n > end) throw new IllegalStateException("bad map tile"); Pb p = new Pb(b, at, at + n); at += n; return p; }
        String text() { Pb p = part(); return new String(b, p.at, p.end - p.at, StandardCharsets.UTF_8); }
        void skip() { if (wire == 0) num(); else if (wire == 1) at += 8; else if (wire == 2) part(); else if (wire == 5) at += 4; else throw new IllegalStateException("bad map tile"); }
    }

    static List<Road> read(byte[] body) {
        List<Road> out = new ArrayList<>();
        Pb tile = new Pb(body, 0, body.length);
        while (tile.next()) {
            if (tile.field == 3 && tile.wire == 2) layer(tile.part(), out);
            else tile.skip();
        }
        return out;
    }

    private static void layer(Pb p, List<Road> out) {
        String name = "";
        int extent = 4096;
        List<Pb> features = new ArrayList<>();
        List<String> keys = new ArrayList<>();
        List<String> values = new ArrayList<>();
        while (p.next()) {
            if (p.field == 1) name = p.text();
            else if (p.field == 2) features.add(p.part());
            else if (p.field == 3) keys.add(p.text());
            else if (p.field == 4) {
                Pb v = p.part();
                String s = "";
                while (v.next()) { if (v.field == 1) s = v.text(); else v.skip(); }
                values.add(s);
            } else if (p.field == 5) extent = (int) p.num();
            else p.skip();
        }
        if (!name.equals("transportation")) return;
        for (Pb f : features) {
            int type = 0;
            int rank = -1;
            Pb shape = null;
            while (f.next()) {
                if (f.field == 2) {
                    Pb t = f.part();
                    while (t.at < t.end) {
                        int k = (int) t.num();
                        int v = (int) t.num();
                        if (keys.get(k).equals("class")) rank = rank(values.get(v));
                    }
                } else if (f.field == 3) type = (int) f.num();
                else if (f.field == 4) shape = f.part();
                else f.skip();
            }
            if (type == 2 && rank >= 0 && shape != null) lines(shape, rank, extent, out);
        }
    }

    private static void lines(Pb g, int rank, float extent, List<Road> out) {
        int x = 0;
        int y = 0;
        List<float[]> run = new ArrayList<>();
        while (g.at < g.end) {
            int c = (int) g.num();
            int what = c & 7;
            if (what == 7) continue;
            for (int i = c >> 3; i > 0; i--) {
                long dx = g.num();
                long dy = g.num();
                x += (int) ((dx >>> 1) ^ -(dx & 1));
                y += (int) ((dy >>> 1) ^ -(dy & 1));
                if (what == 1) done(run, rank, out);
                run.add(new float[] {x / extent, y / extent});
            }
        }
        done(run, rank, out);
    }

    private static void done(List<float[]> run, int rank, List<Road> out) {
        if (run.size() > 1) {
            float[] xy = new float[run.size() * 2];
            for (int i = 0; i < run.size(); i++) { xy[2 * i] = run.get(i)[0]; xy[2 * i + 1] = run.get(i)[1]; }
            out.add(new Road(rank, xy));
        }
        run.clear();
    }
}
