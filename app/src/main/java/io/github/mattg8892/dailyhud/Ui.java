package io.github.mattg8892.dailyhud;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/** The look of the phone app, in one place: black, white text, one green. */
final class Ui {

    static final int BG = 0xFF0A0D0B;
    static final int CARD = 0xFF151A17;
    static final int LINE = 0xFF2A332D;
    static final int TEXT = 0xFFF0F4F1;
    static final int SOFT = 0xFFA3AFA7;
    static final int GREEN = 0xFF44E070;
    static final int AMBER = 0xFFF0B354;

    private Ui() {}

    static int dp(Context c, int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, c.getResources().getDisplayMetrics()));
    }

    static LinearLayout.LayoutParams wide() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    static LinearLayout.LayoutParams wide(Context c, int top) {
        LinearLayout.LayoutParams p = wide();
        p.topMargin = dp(c, top);
        return p;
    }

    static LinearLayout column(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    static LinearLayout row(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }

    static TextView text(Context c, CharSequence s, int sp, int color) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setLineSpacing(0, 1.12f);
        return t;
    }

    static TextView heading(Context c, String s) {
        TextView t = text(c, s, 18, TEXT);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    static GradientDrawable shape(Context c, int fill, int stroke) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(c, 14));
        if (stroke != 0) d.setStroke(dp(c, 1), stroke);
        return d;
    }

    static LinearLayout card(Context c) {
        LinearLayout l = column(c);
        int p = dp(c, 16);
        l.setPadding(p, p, p, p);
        l.setBackground(shape(c, CARD, LINE));
        return l;
    }

    static Button button(Context c, String label, boolean main, Runnable run) {
        Button b = new Button(c);
        b.setAllCaps(false);
        b.setText(label);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTextColor(main ? 0xFF06210F : TEXT);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), shape(c, main ? GREEN : CARD, main ? 0 : LINE), null));
        b.setStateListAnimator(null);
        b.setMinHeight(dp(c, 50));
        b.setPadding(dp(c, 16), dp(c, 8), dp(c, 16), dp(c, 8));
        b.setOnClickListener(v -> run.run());
        return b;
    }

    static EditText field(Context c, String hint) {
        EditText e = new EditText(c);
        e.setHint(hint);
        e.setTextColor(TEXT);
        e.setHintTextColor(SOFT);
        e.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        e.setBackground(shape(c, CARD, LINE));
        e.setPadding(dp(c, 14), dp(c, 12), dp(c, 14), dp(c, 12));
        e.setMinHeight(dp(c, 50));
        return e;
    }

    /** Anything that is easy to hit and hard to take back asks first. */
    static void sure(Activity a, String title, String detail, String yes, Runnable run) {
        new AlertDialog.Builder(a).setTitle(title).setMessage(detail)
                .setNegativeButton("Cancel", null)
                .setPositiveButton(yes, (d, w) -> run.run()).show();
    }

    /** Says what went wrong, when something did. Returns true when all is well. */
    static boolean ok(Context c, String problem) {
        if (problem != null) Toast.makeText(c, problem, Toast.LENGTH_LONG).show();
        return problem == null;
    }

    static void clickable(View v, String describe, Runnable run) {
        v.setOnClickListener(x -> run.run());
        v.setContentDescription(describe);
        v.setFocusable(true);
    }
}
