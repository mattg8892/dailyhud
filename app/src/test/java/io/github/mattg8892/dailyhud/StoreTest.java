package io.github.mattg8892.dailyhud;

import static org.junit.Assert.*;

import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.nio.file.Files;
import java.time.LocalDateTime;
import java.util.List;

public class StoreTest {
    private File dir;
    private int changes;

    @Before public void fresh() throws Exception {
        dir = Files.createTempDirectory("dailyhud").toFile();
        reopen();
        changes = 0;
    }

    private void reopen() {
        Tasks.open(dir, () -> changes++);
        Notes.open(dir, () -> changes++);
    }

    @Test public void tasksSurviveARestart() {
        assertNull(Tasks.add("  buy   milk ", "", false));
        assertEquals("Empty task", Tasks.add("   ", "", false));
        assertEquals(1, changes);
        reopen();
        assertEquals("buy milk", Tasks.open().get(0).title);
    }

    @Test public void doneAndBack() {
        Tasks.add("a", "", false);
        String id = Tasks.open().get(0).id;
        assertNull(Tasks.setDone(id, true));
        assertNotNull("a second press must not count", Tasks.setDone(id, true));
        assertTrue(Tasks.open().isEmpty());
        assertEquals(1, Tasks.done().size());
        assertNull(Tasks.setDone(id, false));
        assertEquals(1, Tasks.open().size());
        assertNull(Tasks.delete(id));
        assertNotNull(Tasks.delete(id));
    }

    @Test public void todayComesFirst() {
        Tasks.add("someday", "", false);
        Tasks.add("next week", "2027-01-12", false);
        Tasks.add("today, no time", "2027-01-05", false);
        Tasks.add("missed", "2027-01-05T09:00", false);
        Tasks.add("later today", "2027-01-05T17:00", false);
        Tasks.add("tomorrow", "2027-01-06", false);
        Tasks.add("hot", "", true);
        List<Tasks.Row> r = Tasks.open(LocalDateTime.of(2027, 1, 5, 12, 0));
        String[] want = {"hot|urgent", "missed|overdue", "later today|due today 5:00 PM", "today, no time|due today",
                "tomorrow|due tomorrow", "next week|due Tue Jan 12", "someday|"};
        for (int i = 0; i < want.length; i++) assertEquals(want[i], r.get(i).title + "|" + r.get(i).label);
        assertTrue(r.get(3).today);
        assertFalse(r.get(4).today);
        assertNotNull(Tasks.add("bad", "2027-13-40", false));
    }

    @Test public void aDamagedFileIsKeptAside() throws Exception {
        Disk.write(new File(dir, "tasks.json"), "{not json");
        reopen();
        assertTrue(Tasks.open().isEmpty());
        assertEquals(1, dir.listFiles((d, n) -> n.startsWith("tasks.json.unreadable")).length);
    }

    @Test public void onePinnedNoteAtMost() {
        Notes.add("one"); Notes.add("two");
        long before = Notes.version();
        String two = Notes.all().get(0).id, one = Notes.all().get(1).id;
        assertNull(Notes.pin(one, true));
        assertNull(Notes.pin(two, true));
        assertTrue(Notes.version() > before);
        reopen();
        assertTrue(Notes.all().get(0).pinned);
        assertFalse(Notes.all().get(1).pinned);
        Notes.pin(two, false);
        for (Notes.Note n : Notes.all()) assertFalse(n.pinned);
        assertNull(Notes.edit(one, "uno"));
        assertEquals("uno", Notes.all().get(1).text);
        assertNull(Notes.delete(two));
        assertEquals(1, Notes.all().size());
    }

    @Test public void fullNotesSaySo() {
        for (int i = 0; i < Notes.MAX; i++) assertNull(Notes.add("n" + i));
        assertNotNull(Notes.add("one more"));
        assertEquals(Notes.MAX, Notes.all().size());
    }

    @Test public void versions() {
        assertTrue(Updates.newer("0.10.0", "0.9.2"));
        assertTrue(Updates.newer("1.0", "0.1.0"));
        assertFalse(Updates.newer("0.1.0", "0.1.0"));
        assertFalse(Updates.newer("0.1.0", "0.2.0"));
        assertFalse(Updates.newer("", "0.1.0"));
        assertFalse(Updates.newer("nightly", "0.1.0"));
    }
}
