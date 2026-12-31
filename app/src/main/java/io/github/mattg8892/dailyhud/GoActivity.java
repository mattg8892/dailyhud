package io.github.mattg8892.dailyhud;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.List;
import java.util.Locale;

/** Go: type a place or hold a finger on the map to drop a pin, then start directions on the glasses. Back goes to Tasks. */
public class GoActivity extends Activity {

    private static final String HOME = "https://dailyhud.invalid/";      // a made-up address: the pages come from this app

    private WebView map;
    private boolean mapReady;
    private EditText field;
    private LinearLayout results;
    private ScrollView resultsBox;
    private LinearLayout panel;
    private Location here;
    private boolean centered;
    private int run;                       // goes up with every search or pin, so a late answer is dropped
    private String name = "";              // the place picked, or "" when none is
    private String address = "";
    private double lat;
    private double lon;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Local.open(this);
        Bridge.start(this);
        LinearLayout root = Ui.column(this);
        root.setBackgroundColor(Ui.BG);
        root.setFitsSystemWindows(true);

        LinearLayout top = Ui.row(this);
        int p = Ui.dp(this, 10);
        top.setPadding(p, p, p, p);
        top.addView(Ui.button(this, "Back", false, this::finish));
        field = Ui.field(this, "Place or address");
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        field.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        field.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_SEARCH) return false;
            search();
            return true;
        });
        LinearLayout.LayoutParams wide = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        wide.setMargins(p, 0, p, 0);
        top.addView(field, wide);
        top.addView(Ui.button(this, "Search", true, this::search));
        root.addView(top, Ui.wide());

        FrameLayout middle = new FrameLayout(this);
        map = new WebView(this);
        map.setBackgroundColor(Ui.BG);
        map.getSettings().setJavaScriptEnabled(true);
        map.getSettings().setAllowFileAccess(false);
        map.getSettings().setAllowContentAccess(false);
        map.setLongClickable(false);
        map.setHapticFeedbackEnabled(false);
        map.addJavascriptInterface(new FromMap(), "DailyHUD");
        map.setWebViewClient(new Pages());
        middle.addView(map, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        resultsBox = new ScrollView(this);
        resultsBox.setBackgroundColor(Ui.BG);
        resultsBox.setVisibility(View.GONE);
        results = Ui.column(this);
        results.setPadding(p, 0, p, p);
        resultsBox.addView(results);
        middle.addView(resultsBox, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.TOP));
        root.addView(middle, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        panel = Ui.column(this);
        panel.setPadding(p + p / 2, p, p + p / 2, p);
        panel.setBackgroundColor(Ui.CARD);
        root.addView(panel, Ui.wide());
        setContentView(root);

        if (saved != null) {
            name = saved.getString("name", "");
            address = saved.getString("address", "");
            lat = saved.getDouble("lat");
            lon = saved.getDouble("lon");
        }
        map.loadUrl(HOME + "index.html");
        if (!canLocate() && saved == null) requestPermissions(new String[] {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, 1);
        drawPanel("");
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString("name", name);
        out.putString("address", address);
        out.putDouble("lat", lat);
        out.putDouble("lon", lon);
    }

    @Override
    protected void onResume() {
        super.onResume();
        map.onResume();
        Local.setListener(() -> drawPanel(""));        // the trip may end from the glasses
        locate();
        drawPanel("");
    }

    @Override
    protected void onPause() {
        Local.setListener(null);
        map.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        map.destroy();
        super.onDestroy();
    }

    /** Back closes the list of results first, then the screen. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (resultsBox.getVisibility() == View.VISIBLE) resultsBox.setVisibility(View.GONE);
        else super.onBackPressed();
    }

    // ---- The map -------------------------------------------------------------------------------

    /** Hands the map its own pages from inside this app, and lets it fetch map data and nothing else. */
    private final class Pages extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            String url = r.getUrl().toString();
            if (url.startsWith("https://tiles.openfreemap.org/") || url.startsWith("blob:") || url.startsWith("data:")) return null;
            String file = r.getUrl().getLastPathSegment();
            if (url.startsWith(HOME) && file != null) {
                try {
                    String type = file.endsWith(".html") ? "text/html" : file.endsWith(".css") ? "text/css" : "application/javascript";
                    return new WebResourceResponse(type, "utf-8", getAssets().open("map/" + file));
                } catch (IOException ignored) {
                    // Not one of ours: refused below.
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0]));
        }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (r.hasGesture() && "https".equals(r.getUrl().getScheme())) MainActivity.browse(GoActivity.this, r.getUrl().toString());   // the map credits
            return true;
        }
        @Override public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
            finish();                                  // Android took the map down to save memory
            return true;
        }
    }

    /** What the map tells the app. Android calls these on another thread. */
    private final class FromMap {
        @JavascriptInterface public void ready() {
            runOnUiThread(() -> {
                mapReady = true;
                if (!name.isEmpty()) { centered = true; tell("show", lat, lon, ""); }
                showHere();
            });
        }
        @JavascriptInterface public void pin(double a, double b) { runOnUiThread(() -> dropped(a, b)); }
        @JavascriptInterface public void trouble() {
            runOnUiThread(() -> { if (name.isEmpty()) drawPanel("The map did not load. Check the connection. Search still works."); });
        }
    }

    private void tell(String what, double a, double b, String more) {
        if (mapReady) map.evaluateJavascript(String.format(Locale.US, "%s(%.6f,%.6f%s)", what, a, b, more), null);
    }

    private void dropped(double a, double b) {
        if (!(Math.abs(a) <= 85) || !(Math.abs(b) <= 360)) return;
        b = ((b + 180) % 360 + 360) % 360 - 180;
        final int my = ++run;
        pick("Dropped pin", "", a, b);
        final double toLat = a;
        final double toLon = b;
        if (!TomTomKey.isSet(this)) return;
        work(() -> {
            String found = new TomTom(TomTomKey.get(this), Web::get).address(toLat, toLon);
            runOnUiThread(() -> { if (my == run && !found.isEmpty()) { address = found; drawPanel(""); } });
        });
    }

    // ---- Where the phone is -----------------------------------------------------------------------

    private boolean canLocate() {
        return checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] granted) {
        super.onRequestPermissionsResult(code, permissions, granted);
        locate();
        drawPanel("");
    }

    /** Only while this screen is up, to start the map here and to look for places nearby. */
    private void locate() {
        if (!canLocate()) return;
        try {
            LocationManager m = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            for (String p : m.getProviders(true)) take(m.getLastKnownLocation(p));
            if (Build.VERSION.SDK_INT >= 30) for (String p : m.getProviders(true)) {
                if (!p.equals(LocationManager.PASSIVE_PROVIDER)) m.getCurrentLocation(p, null, getMainExecutor(), this::take);
            }
        } catch (RuntimeException ignored) {
            // Location is off, or this phone lacks a provider: the map and search work without it.
        }
    }

    private void take(Location l) {
        if (l == null || isFinishing() || isDestroyed()) return;
        if (here != null && l.getElapsedRealtimeNanos() < here.getElapsedRealtimeNanos()) return;
        here = l;
        showHere();
    }

    private void showHere() {
        if (here == null || !mapReady) return;
        tell("here", here.getLatitude(), here.getLongitude(), centered ? ",false" : ",true");
        centered = true;
    }

    // ---- Search -----------------------------------------------------------------------------------

    private void search() {
        String q = field.getText().toString().trim();
        if (q.isEmpty()) return;
        ((InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(field.getWindowToken(), 0);
        field.clearFocus();
        final int my = ++run;
        final Location at = here;
        list("Searching…", null);
        work(() -> {
            List<TomTom.Place> found = null;
            String why = "";
            try {
                TomTom t = new TomTom(TomTomKey.get(this), Web::get);
                found = at == null ? t.find(q) : t.find(q, at.getLatitude(), at.getLongitude());
                if (found.isEmpty()) why = "Nothing found. Try the street address with the town.";
            } catch (TomTom.Refused e) { why = e.getMessage(); } catch (Exception e) { why = "Search did not work just now. Try again."; }
            final List<TomTom.Place> places = found;
            final String say = why;
            runOnUiThread(() -> { if (my == run) list(say, places); });
        });
    }

    private void list(String say, List<TomTom.Place> places) {
        if (isDestroyed()) return;
        results.removeAllViews();
        if (!say.isEmpty()) results.addView(Ui.text(this, say, 16, Ui.SOFT), Ui.wide(this, 10));
        if (places != null) for (TomTom.Place p : places) {
            LinearLayout card = Ui.card(this);
            card.addView(Ui.heading(this, p.name));
            String line = (p.address.equals(p.name) ? "" : p.address) + (here == null ? "" : (p.address.equals(p.name) ? "" : "\n") + Trip.far(p.meters) + " away");
            if (!line.isEmpty()) card.addView(Ui.text(this, line, 15, Ui.SOFT), Ui.wide(this, 4));
            Ui.clickable(card, "Choose " + p.name, () -> {
                run++;
                pick(p.name, p.address.equals(p.name) ? "" : p.address, p.lat, p.lon);
                tell("show", p.lat, p.lon, "");
            });
            results.addView(card, Ui.wide(this, 10));
        }
        resultsBox.scrollTo(0, 0);
        resultsBox.setVisibility(View.VISIBLE);
    }

    // ---- The place that is picked -------------------------------------------------------------------

    private void pick(String what, String where, double a, double b) {
        name = what;
        address = where;
        lat = a;
        lon = b;
        resultsBox.setVisibility(View.GONE);
        drawPanel("");
    }

    private void drawPanel(String say) {
        if (isDestroyed()) return;
        panel.removeAllViews();
        String to = Trip.to();
        if (!to.isEmpty()) {
            LinearLayout row = Ui.row(this);
            row.addView(Ui.text(this, "Navigating to " + to, 16, Ui.GREEN), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            row.addView(Ui.button(this, "End", false, () -> { if (Trip.stop()) Bridge.changed(); drawPanel(""); }));
            panel.addView(row, Ui.wide());
        }
        if (!TomTomKey.isSet(this)) {
            panel.addView(Ui.text(this, "Directions need your TomTom key. Add it in Setup, card 8.", 16, Ui.AMBER), Ui.wide(this, 4));
            return;
        }
        if (name.isEmpty()) {
            panel.addView(Ui.text(this, say.isEmpty() ? "Search for a place, or press and hold the map to drop a pin." : say, 16, Ui.SOFT), Ui.wide(this, 4));
            return;
        }
        TextView title = Ui.heading(this, name);
        panel.addView(title, Ui.wide(this, 4));
        if (!address.isEmpty()) panel.addView(Ui.text(this, address, 15, Ui.SOFT), Ui.wide(this, 2));
        panel.addView(Ui.button(this, "Start on glasses", true, this::go), Ui.wide(this, 10));
    }

    private void go() {
        boolean glasses = System.currentTimeMillis() - Bridge.lastContact < 90_000;
        // On the glasses a pin is named by its address: "Dropped pin" says nothing once you are driving.
        String to = name.equals("Dropped pin") && !address.isEmpty() ? address.split(",")[0].trim() : name;
        Trip.start(to, lat, lon);
        Bridge.changed();
        name = "";
        address = "";
        if (mapReady) map.evaluateJavascript("clearPin()", null);
        drawPanel("");
        Ui.ok(this, glasses ? "Started. Look at the clock screen on your glasses." : "Started, but the glasses app is not connected. Open DailyHUD on the glasses.");
    }

    private void work(Runnable r) {
        Thread t = new Thread(r, "dailyhud-go");
        t.setDaemon(true);
        t.start();
    }
}
