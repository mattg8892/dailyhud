package io.github.mattg8892.dailyhud;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;
import android.text.InputType;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Toast;

/** One message, with the replies you can send. Back returns to the message list. */
public class ReplyActivity extends Activity {

    static final String EXTRA_KEY = "key";

    // The same short list the glasses offer.
    static final String[] CANNED = {
            "Yes",
            "No",
            "OK",
            "On my way",
            "Call you in a few",
            "Can't talk right now, I'll text you later",
            "Thanks",
    };

    private String key;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        key = getIntent().getStringExtra(EXTRA_KEY);
        MsgStore.Entry e = key == null ? null : MsgStore.get(key);
        if (e == null) {
            Toast.makeText(this, "That message is no longer available.", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }

        int pad = Ui.dp(this, 18);
        LinearLayout column = Ui.column(this);
        column.setPadding(pad, pad, pad, pad);
        Button back = Ui.button(this, "‹  Texts", false, this::finish);
        column.addView(back, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        column.addView(Ui.text(this, e.who, 24, Ui.TEXT), Ui.wide(this, 16));
        column.addView(Ui.text(this, e.text, 18, Ui.TEXT), Ui.wide(this, 8));

        EditText typed = Ui.field(this, "Type a reply");
        typed.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        typed.setId(android.R.id.edit);                // so half-typed words survive turning the phone
        column.addView(typed, Ui.wide(this, 20));
        column.addView(Ui.button(this, "Send", true, () -> {
            String text = typed.getText().toString().trim();
            if (text.isEmpty()) Toast.makeText(this, "Type something first.", Toast.LENGTH_SHORT).show();
            else confirm(text);
        }), Ui.wide(this, 10));

        column.addView(Ui.text(this, "Quick replies", 15, Ui.SOFT), Ui.wide(this, 24));
        for (String reply : CANNED) column.addView(Ui.button(this, reply, false, () -> confirm(reply)), Ui.wide(this, 8));

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Ui.BG);
        scroll.setFitsSystemWindows(true);
        scroll.addView(column);
        setContentView(scroll);
    }

    /** Nothing is sent without this "Send?" step. */
    private void confirm(String reply) {
        MsgStore.Entry e = MsgStore.get(key);
        if (e == null) {
            Toast.makeText(this, "That message is no longer available.", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Send this reply?")
                .setMessage("To: " + e.who + " (" + e.appLabel + ")\n\n\"" + reply + "\"")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Send", (dialog, which) -> {
                    String problem = MsgStore.send(this, key, reply);
                    if (problem == null) {
                        Toast.makeText(this, "Sent to " + e.who, Toast.LENGTH_SHORT).show();
                        finish();
                    } else {
                        new AlertDialog.Builder(this)
                                .setTitle("Not sent")
                                .setMessage(problem)
                                .setPositiveButton("OK", null)
                                .show();
                    }
                })
                .show();
    }
}
