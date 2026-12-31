package io.github.mattg8892.dailyhud;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Quick notes, newest first. One file on this phone. At most one is pinned to the dashboard. */
final class Notes {

    static final class Note {
        final String id;
        final String text;
        final boolean pinned;
        Note(String id, String text, boolean pinned) { this.id = id; this.text = text; this.pinned = pinned; }
    }

    static final int MAX = 100;
    static final int MAX_TEXT = 400;

    private static File file;
    private static Runnable onChange = () -> {};
    private static List<Note> notes = new ArrayList<>();
    private static long version = System.currentTimeMillis();     // moves with every change, and is never reused after a restart

    private Notes() {}

    static synchronized void open(File dir, Runnable changed) {
        file = new File(dir, "notes.json");
        onChange = changed;
        notes = new ArrayList<>();
        try {
            String text = Disk.read(file);
            if (text == null) return;
            JSONArray arr = new JSONObject(text).getJSONArray("notes");
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                notes.add(new Note(o.getString("id"), o.getString("text"), o.optBoolean("pinned", false)));
            }
        } catch (Exception e) {
            notes = new ArrayList<>();
            Disk.setAside(file);
        }
    }

    static synchronized long version() { return version; }
    static synchronized List<Note> all() { return new ArrayList<>(notes); }

    static synchronized String add(String text) {
        String t = clean(text);
        if (t.isEmpty()) return "Empty note";
        if (notes.size() >= MAX) return "Notes are full. Delete some first.";
        List<Note> next = new ArrayList<>(notes);
        next.add(0, new Note(UUID.randomUUID().toString(), t, false));
        return save(next);
    }

    static synchronized String edit(String id, String text) {
        String t = clean(text);
        if (t.isEmpty()) return "Empty note";
        List<Note> next = new ArrayList<>();
        boolean found = false;
        for (Note n : notes) {
            boolean hit = n.id.equals(id);
            found |= hit;
            next.add(hit ? new Note(n.id, t, n.pinned) : n);
        }
        return found ? save(next) : "That note is gone";
    }

    static synchronized String pin(String id, boolean on) {
        List<Note> next = new ArrayList<>();
        boolean found = false;
        for (Note n : notes) {
            boolean hit = n.id.equals(id);
            found |= hit;
            next.add(new Note(n.id, n.text, hit ? on : n.pinned && !on));
        }
        return found ? save(next) : "That note is gone";
    }

    static synchronized String delete(String id) {
        List<Note> next = new ArrayList<>(notes);
        return next.removeIf(n -> n.id.equals(id)) ? save(next) : "That note is gone";
    }

    private static String clean(String text) {
        String t = text == null ? "" : text.replaceAll("\\s+", " ").trim();
        return t.length() > MAX_TEXT ? t.substring(0, MAX_TEXT) : t;
    }

    private static String save(List<Note> next) {
        try {
            JSONArray arr = new JSONArray();
            for (Note n : next) arr.put(new JSONObject().put("id", n.id).put("text", n.text).put("pinned", n.pinned));
            Disk.write(file, new JSONObject().put("notes", arr).toString());
        } catch (Exception e) {
            return "Could not save it on the phone";
        }
        notes = next;
        version++;
        onChange.run();
        return null;
    }
}
