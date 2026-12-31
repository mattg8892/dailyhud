package io.github.mattg8892.dailyhud;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DatePickerDialog;
import android.app.TimePickerDialog;
import android.text.InputType;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** One task: its words, when it is due, and whether it is urgent. */
final class TaskEditor {

    private final Activity a;
    private final Tasks.Row task;
    private LocalDate day;
    private LocalTime time;
    private TextView due;
    private LinearLayout timeRow;
    private android.widget.Button toCalendar;

    TaskEditor(Activity a, Tasks.Row task) {
        this.a = a;
        this.task = task;
        if (!task.due.isEmpty()) {
            day = LocalDate.parse(task.due.substring(0, 10));
            if (task.due.length() > 10) time = LocalDateTime.parse(task.due).toLocalTime();
        }
    }

    void show() {
        LinearLayout box = Ui.column(a);
        int p = Ui.dp(a, 20);
        box.setPadding(p, p / 2, p, 0);

        EditText title = Ui.field(a, "Task");
        title.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        title.setText(task.title);
        box.addView(title, Ui.wide());

        due = Ui.text(a, "", 16, Ui.TEXT);
        box.addView(due, Ui.wide(a, 16));
        LinearLayout quick = Ui.row(a);
        half(quick, "Today", () -> { day = LocalDate.now(); paint(); });
        half(quick, "Tomorrow", () -> { day = LocalDate.now().plusDays(1); paint(); });
        box.addView(quick, Ui.wide(a, 8));
        LinearLayout other = Ui.row(a);
        half(other, "Pick a date", this::pickDay);
        half(other, "No date", () -> { day = null; time = null; paint(); });
        box.addView(other, Ui.wide(a, 8));
        timeRow = Ui.row(a);
        half(timeRow, "Set a time", this::pickTime);
        half(timeRow, "No time", () -> { time = null; paint(); });
        box.addView(timeRow, Ui.wide(a, 8));

        toCalendar = Ui.button(a, "Add to calendar", false, () -> {
            if (!CalendarAdd.allowed(a)) {
                Ui.ok(a, "First go to Setup and tap \"Allow adding events\".");
                return;
            }
            if (Ui.ok(a, CalendarAdd.add(a, title.getText().toString(), dueText(), 60))) {
                CalendarAdd.Cal cal = CalendarAdd.chosen(a);
                android.widget.Toast.makeText(a, "On your calendar" + (cal == null ? "" : ": " + cal.name), android.widget.Toast.LENGTH_SHORT).show();
            }
        });
        box.addView(toCalendar, Ui.wide(a, 8));

        CheckBox urgent = new CheckBox(a);
        urgent.setText("Urgent (stays on the glasses' dashboard)");
        urgent.setTextColor(Ui.TEXT);
        urgent.setTextSize(16);
        urgent.setMinHeight(Ui.dp(a, 48));
        urgent.setChecked(task.urgent);
        box.addView(urgent, Ui.wide(a, 10));
        paint();

        ScrollView scroll = new ScrollView(a);
        scroll.addView(box);
        new AlertDialog.Builder(a).setTitle("Edit task").setView(scroll)
                .setPositiveButton("Save", (d, w) -> Ui.ok(a, Tasks.edit(task.id, title.getText().toString(), dueText(), urgent.isChecked())))
                .setNegativeButton("Cancel", null)
                .setNeutralButton("Delete", (d, w) -> Ui.sure(a, "Delete this task?", task.title, "Delete", () -> Ui.ok(a, Tasks.delete(task.id))))
                .show();
    }

    private void half(LinearLayout row, String label, Runnable run) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        if (row.getChildCount() > 0) p.leftMargin = Ui.dp(a, 8);
        row.addView(Ui.button(a, label, false, run), p);
    }

    private String dueText() {
        if (day == null) return "";
        return time == null ? day.toString() : LocalDateTime.of(day, time.withSecond(0).withNano(0)).toString();
    }

    private void paint() {
        due.setText(day == null ? "Due: no date" : "Due: " + day.format(DateTimeFormatter.ofPattern("EEEE, MMM d", Locale.US))
                + (time == null ? "" : " at " + time.format(DateTimeFormatter.ofPattern("h:mm a", Locale.US))));
        toCalendar.setVisibility(day == null || time == null ? android.view.View.GONE : android.view.View.VISIBLE);
        timeRow.setVisibility(day == null ? android.view.View.GONE : android.view.View.VISIBLE);
    }

    private void pickDay() {
        LocalDate from = day == null ? LocalDate.now() : day;
        new DatePickerDialog(a, (v, y, m, d) -> { day = LocalDate.of(y, m + 1, d); paint(); },
                from.getYear(), from.getMonthValue() - 1, from.getDayOfMonth()).show();
    }

    private void pickTime() {
        LocalTime from = time == null ? LocalTime.of(9, 0) : time;
        new TimePickerDialog(a, (v, h, m) -> { time = LocalTime.of(h, m); paint(); },
                from.getHour(), from.getMinute(), android.text.format.DateFormat.is24HourFormat(a)).show();
    }
}
