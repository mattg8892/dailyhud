package io.github.mattg8892.dailyhud;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/** The task list. It is one file on this phone; nothing is synced anywhere. */
final class Tasks {

    static final class Task {
        String id;
        String title;
        String due = "";       // "", "2027-01-05" or "2027-01-05T17:00", in the phone's own time
        boolean urgent;
        long created;
        long doneAt;           // 0 while it is open
    }

    /** An open task as it is shown: with its label worked out for right now. */
    static final class Row {
        String id;
        String title;
        String label;          // "overdue", "due today 5:00 PM", "urgent", ...
        boolean today;         // due today, overdue or urgent
        boolean urgent;
        String due;
    }

    static final int MAX_OPEN = 300;
    private static final int MAX_DONE = 200;       // finished tasks kept, newest first
    private static final int MAX_TITLE = 400;

    private static File file;
    private static Runnable onChange = () -> {};
    private static List<Task> tasks = new ArrayList<>();

    private Tasks() {}

    static synchronized void open(File dir, Runnable changed) {
        file = new File(dir, "tasks.json");
        onChange = changed;
        tasks = new ArrayList<>();
        load();
        takeNotes(dir);
    }

    private static void load() {
        try {
            String text = Disk.read(file);
            if (text == null) return;
            JSONArray arr = new JSONObject(text).getJSONArray("tasks");
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                Task t = new Task();
                t.id = o.getString("id");
                t.title = o.getString("title");
                t.due = o.optString("due", "");
                t.urgent = o.optBoolean("urgent", false);
                t.created = o.optLong("created", 0);
                t.doneAt = o.optLong("doneAt", 0);
                tasks.add(t);
            }
        } catch (Exception e) {
            tasks = new ArrayList<>();
            Disk.setAside(file);
        }
    }

    /**
     * Version 0.1 kept notes in a file of their own. They become tasks, once: a pinned note becomes an
     * urgent task. The old file is only put away after the tasks are safely on disk, and a note that is
     * already a task is never added twice.
     */
    private static void takeNotes(File dir) {
        File old = new File(dir, "notes.json");
        try {
            String text = Disk.read(old);
            if (text == null) return;
            JSONArray arr = new JSONObject(text).getJSONArray("notes");
            List<Task> next = copy();
            long now = System.currentTimeMillis();
            for (int i = arr.length() - 1; i >= 0; i--) {              // the file is newest first
                JSONObject o = arr.getJSONObject(i);
                String title = clean(o.getString("text"));
                if (title.isEmpty() || find(next, o.getString("id")) != null) continue;
                Task t = new Task();
                t.id = o.getString("id");
                t.title = title;
                t.urgent = o.optBoolean("pinned", false);
                t.created = now + arr.length() - i;
                next.add(t);
            }
            if (save(next) == null) old.renameTo(new File(dir, "notes-moved-to-tasks.json"));
        } catch (Exception e) {
            // Left where it is: nothing is lost, and it is tried again next time.
        }
    }

    /** Adds a task. Returns null on success or a short reason. */
    static String add(String title, String due, boolean urgent) {
        String t = clean(title);
        if (t.isEmpty()) return "Empty task";
        if (!validDue(due)) return "That date did not make sense";
        synchronized (Tasks.class) {
            int open = 0;
            for (Task x : tasks) if (x.doneAt == 0) open++;
            if (open >= MAX_OPEN) return "The list is full. Finish or delete some tasks first.";
            Task task = new Task();
            task.id = UUID.randomUUID().toString();
            task.title = t;
            task.due = due;
            task.urgent = urgent;
            task.created = System.currentTimeMillis();
            List<Task> next = copy();
            next.add(task);
            return save(next);
        }
    }

    static String edit(String id, String title, String due, boolean urgent) {
        String t = clean(title);
        if (t.isEmpty()) return "Empty task";
        if (!validDue(due)) return "That date did not make sense";
        synchronized (Tasks.class) {
            List<Task> next = copy();
            Task task = find(next, id);
            if (task == null) return "That task is no longer on the list";
            task.title = t;
            task.due = due;
            task.urgent = urgent;
            return save(next);
        }
    }

    /** Changes the date or the urgency of an open task and leaves its words alone. */
    static synchronized String change(String id, String due, boolean urgent) {
        if (!validDue(due)) return "That date did not make sense";
        List<Task> next = copy();
        Task task = find(next, id);
        if (task == null || task.doneAt != 0) return "That task is no longer open";
        task.due = due;
        task.urgent = urgent;
        return save(next);
    }

    static synchronized String setDone(String id, boolean done) {
        List<Task> next = copy();
        Task task = find(next, id);
        if (task == null || (done && task.doneAt != 0)) return "That task is no longer open";
        task.doneAt = done ? System.currentTimeMillis() : 0;
        List<Task> finished = new ArrayList<>();
        for (Task x : next) if (x.doneAt != 0) finished.add(x);
        finished.sort((a, b) -> Long.compare(b.doneAt, a.doneAt));
        for (int i = MAX_DONE; i < finished.size(); i++) next.remove(finished.get(i));
        return save(next);
    }

    static synchronized String delete(String id) {
        List<Task> next = copy();
        if (!next.removeIf(t -> t.id.equals(id))) return "That task is no longer on the list";
        return save(next);
    }

    static synchronized String clearDone() {
        List<Task> next = copy();
        next.removeIf(t -> t.doneAt != 0);
        return save(next);
    }

    /** Finished tasks, the latest first. */
    static synchronized List<Task> done() {
        List<Task> out = new ArrayList<>();
        for (Task t : copy()) if (t.doneAt != 0) out.add(t);
        out.sort((a, b) -> Long.compare(b.doneAt, a.doneAt));
        return out;
    }

    static List<Row> open() { return open(LocalDateTime.now()); }

    /** Open tasks: what matters today first, then the rest; urgent, then by date, then by age. */
    static synchronized List<Row> open(LocalDateTime now) {
        List<Task> open = new ArrayList<>();
        for (Task t : tasks) if (t.doneAt == 0) open.add(t);
        open.sort((a, b) -> {
            if (a.urgent != b.urgent) return a.urgent ? -1 : 1;
            // A task with a day but no time counts as the end of that day.
            String x = a.due.isEmpty() ? "~" : a.due.length() == 10 ? a.due + "T99" : a.due;
            String y = b.due.isEmpty() ? "~" : b.due.length() == 10 ? b.due + "T99" : b.due;
            int by = x.compareTo(y);
            return by != 0 ? by : Long.compare(a.created, b.created);
        });
        List<Row> today = new ArrayList<>();
        List<Row> later = new ArrayList<>();
        for (Task t : open) {
            Row r = row(t, now);
            (r.today ? today : later).add(r);
        }
        today.addAll(later);
        return today;
    }

    private static Row row(Task t, LocalDateTime now) {
        Row r = label(t.due, t.urgent, now);
        r.id = t.id;
        r.title = t.title;
        return r;
    }

    /** How a task with this date and urgency is described right now, and whether it matters today. */
    static Row label(String dueOn, boolean urgent, LocalDateTime now) {
        Row r = new Row();
        r.urgent = urgent;
        r.due = dueOn;
        r.today = urgent;
        String when = "";
        if (!dueOn.isEmpty()) {
            boolean timed = dueOn.length() > 10;
            LocalDate day = LocalDate.parse(dueOn.substring(0, 10));
            String time = timed ? " " + LocalDateTime.parse(dueOn).format(DateTimeFormatter.ofPattern("h:mm a", Locale.US)) : "";
            boolean late = timed ? LocalDateTime.parse(dueOn).isBefore(now) : day.isBefore(now.toLocalDate());
            if (late) { when = "overdue"; r.today = true; }
            else if (day.equals(now.toLocalDate())) { when = "due today" + time; r.today = true; }
            else if (day.equals(now.toLocalDate().plusDays(1))) when = "due tomorrow" + time;
            else when = "due " + day.format(DateTimeFormatter.ofPattern("EEE MMM d", Locale.US)) + time;
        }
        r.label = urgent ? (when.isEmpty() ? "urgent" : "urgent, " + when) : when;
        return r;
    }

    static boolean validDue(String due) {
        if (due == null) return false;
        if (due.isEmpty()) return true;
        try {
            if (due.length() == 10) LocalDate.parse(due);
            else LocalDateTime.parse(due);
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static String clean(String title) {
        String t = title == null ? "" : title.replaceAll("\\s+", " ").trim();
        return t.length() > MAX_TITLE ? t.substring(0, MAX_TITLE) : t;
    }

    private static Task find(List<Task> in, String id) {
        for (Task t : in) if (t.id.equals(id)) return t;
        return null;
    }

    private static List<Task> copy() {
        List<Task> out = new ArrayList<>();
        for (Task t : tasks) {
            Task c = new Task();
            c.id = t.id; c.title = t.title; c.due = t.due; c.urgent = t.urgent; c.created = t.created; c.doneAt = t.doneAt;
            out.add(c);
        }
        return out;
    }

    /** The change only counts once it is on disk: a failed write leaves the list as it was. */
    private static String save(List<Task> next) {
        try {
            JSONArray arr = new JSONArray();
            for (Task t : next) {
                arr.put(new JSONObject().put("id", t.id).put("title", t.title).put("due", t.due)
                        .put("urgent", t.urgent).put("created", t.created).put("doneAt", t.doneAt));
            }
            Disk.write(file, new JSONObject().put("tasks", arr).toString());
        } catch (Exception e) {
            return "Could not save it on the phone";
        }
        tasks = next;
        onChange.run();
        return null;
    }
}
