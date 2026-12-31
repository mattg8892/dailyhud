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

    @Test public void oldNotesBecomeTasksOnce() throws Exception {
        Tasks.add("already here", "", false);
        String notes = "{\"notes\":[{\"id\":\"n2\",\"text\":\"Gate code 4411\",\"pinned\":true},{\"id\":\"n1\",\"text\":\"Locker 12\",\"pinned\":false}]}";
        Disk.write(new File(dir, "notes.json"), notes);
        reopen();
        List<Tasks.Row> r = Tasks.open();
        assertEquals(3, r.size());
        assertEquals("Gate code 4411|urgent", r.get(0).title + "|" + r.get(0).label);
        assertFalse(new File(dir, "notes.json").exists());
        assertTrue(new File(dir, "notes-moved-to-tasks.json").exists());
        Disk.write(new File(dir, "notes.json"), notes);         // as if putting the old file away had failed
        reopen();
        assertEquals(3, Tasks.open().size());
    }

    @Test public void changeLeavesTheWordsAlone() {
        Tasks.add("Gate code", "", false);
        String id = Tasks.open().get(0).id;
        assertNull(Tasks.change(id, "2027-01-02", true));
        reopen();
        Tasks.Row r = Tasks.open(LocalDateTime.of(2026, 12, 31, 9, 0)).get(0);
        assertEquals("Gate code|urgent, due Sat Jan 2", r.title + "|" + r.label);
        assertNotNull(Tasks.change(id, "soon", true));
        Tasks.setDone(id, true);
        assertNotNull(Tasks.change(id, "", false));
    }

    @Test public void alertsPopUpOnceEach() {
        Alerts.clear();
        assertTrue(Alerts.put("k1", "Claude", "Claude", "Your answer is ready", 1000));
        assertEquals("Your answer is ready", Alerts.list(1000).get(0).text);
        assertFalse("the same thing posted again", Alerts.put("k1", "Claude", "Claude", "Your answer is  ready", 1500));
        assertTrue(Alerts.put("k1", "Claude", "Trip plan", "Here is the plan", 2000));
        assertEquals(1, Alerts.list(2000).size());
        assertEquals("Trip plan: Here is the plan", Alerts.list(2000).get(0).text);
        Alerts.done(Alerts.list(2000).get(0).id);
        assertTrue(Alerts.list(2000).isEmpty());
        assertFalse("closed, then posted again unchanged", Alerts.put("k1", "Claude", "Trip plan", "Here is the plan", 2500));
        assertFalse(Alerts.put("k2", "Claude", "", " ", 2500));
        for (int i = 0; i < 6; i++) Alerts.put("m" + i, "Mail", "", "mail " + i, 3000 + i);
        assertEquals("[mail 3, mail 4, mail 5]", texts(4000));
        assertTrue(Alerts.removed("m4"));
        assertEquals("[mail 3, mail 5]", texts(4000));
        assertTrue(Alerts.list(3000 + Alerts.KEEP_MS + 100).isEmpty());
    }

    private static String texts(long now) {
        List<String> out = new java.util.ArrayList<>();
        for (Alerts.Alert a : Alerts.list(now)) out.add(a.text);
        return out.toString();
    }

    private static String nav(String title, String text, String small) {
        Nav.Step s = Nav.parse(title, text, small);
        return s.distance + "|" + s.turn + "|" + s.arrive;
    }

    @Test public void directionsHoweverMapsWordsThem() {
        assertEquals("500 ft|Turn right onto Green Bay Rd|10:45 AM ETA", nav("500 ft", "Turn right onto Green Bay Rd", "10:45 AM ETA"));
        assertEquals("0.3 mi|Green Bay Rd|12 min · 3.4 mi · 10:45 AM ETA", nav("0.3\u00a0mi - Green Bay Rd", "", "12 min · 3.4 mi · 10:45 AM ETA"));
        assertEquals("200 m|Turn left|", nav("In 200 m, Turn left", "", ""));
        assertEquals("1.2 mi|Merge onto I-94 E|", nav("Merge onto I-94 E", "1.2 mi", ""));
        assertEquals("|Head north on 4th St|12 min · 3.4 mi · 10:45 AM", nav("Head north on 4th St", "12 min · 3.4 mi · 10:45 AM", ""));
        assertEquals("½ mi|Take exit 344|", nav("½ mi · Take exit 344", "", ""));
        assertEquals("|Turn right onto 60th St|", nav("Turn right onto 60th St", "", ""));
        assertEquals("a street name with a number is no distance", "|Continue on 7 Mile Rd|", nav("Continue on 7 Mile Rd", "", ""));
    }

    @Test public void whichArrowAndWhichRoad() {
        String[][] want = {
            {"Use the right 2 lanes to turn slightly right onto US-10 (signs for I-39 N/Portage)", "slight-right", "US-10"},
            {"Turn right onto Green Bay Rd", "right", "Green Bay Rd"},
            {"Turn left onto Right Fork Rd", "left", "Right Fork Rd"},
            {"Use the left lane to turn left onto 60th St", "left", "60th St"},
            {"Continue onto Left Hand Dr", "straight", "Left Hand Dr"},
            {"Continue on Right Fork Rd", "straight", "Continue on Right Fork Rd"},
            {"Keep left at the fork", "slight-left", "Keep left at the fork"},
            {"Make a U-turn at 7th Ave", "uturn-left", "Make a U-turn at 7th Ave"},
            {"Sharp left onto Pine St", "sharp-left", "Pine St"},
            {"Take the exit on the right onto WI-50 W", "slight-right", "WI-50 W"},
            {"Take exit 344 for WI-50", "", "Take exit 344 for WI-50"},
            {"At the roundabout, take the 2nd exit onto Main St", "round", "2nd exit, Main St"},
            {"Your destination is on the right", "end", "Your destination is on the right"},
            {"Head north on 4th St", "straight", "Head north on 4th St"},
            {"Stay on I-39", "straight", "Stay on I-39"},
            {"Use any lane to merge onto I-94 E", "", "I-94 E"},
        };
        for (String[] w : want) assertEquals(w[1] + "|" + w[2], Nav.arrowFor(w[0]) + "|" + Nav.roadIn(w[0]));
        Nav.Step s = Nav.parse("8.0 mi · Use the right 2 lanes to turn slightly right onto US-10 (signs for I-39 N/Portage)", "", "Arrive 11:31 AM");
        assertEquals("8.0 mi|slight-right|US-10", s.distance + "|" + s.arrow + "|" + s.road);
    }

    @Test public void directionsComeAndGo() {
        Nav.clear();
        assertTrue(Nav.put("k", "500 ft", "Turn right", "", "raw"));
        assertFalse(Nav.put("k", "500 ft", "Turn right", "", "raw"));
        assertTrue(Nav.put("k", "450 ft", "Turn right", "", "raw"));
        assertFalse(Nav.removed("other"));
        assertTrue(Nav.removed("k"));
        assertNull(Nav.now());
    }

    @Test public void damagedNotesAreLeftAlone() throws Exception {
        Disk.write(new File(dir, "notes.json"), "{oops");
        reopen();
        assertTrue(new File(dir, "notes.json").exists());
    }

    private static final java.time.ZoneId CHICAGO = java.time.ZoneId.of("America/Chicago");
    private static long at(String local) { return LocalDateTime.parse(local).atZone(CHICAGO).toInstant().toEpochMilli(); }
    private static long utc(String day) { return java.time.LocalDate.parse(day).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli(); }

    @Test public void eventsLandOnTheRightDay() {
        List<Agenda.Event> all = java.util.Arrays.asList(
                new Agenda.Event("Dentist", at("2026-12-31T15:00"), at("2026-12-31T16:00"), false),
                new Agenda.Event("Breakfast", at("2026-12-31T07:00"), at("2026-12-31T08:00"), false),
                new Agenda.Event("New Year", utc("2027-01-01"), utc("2027-01-02"), true),
                new Agenda.Event("Trash day", utc("2026-12-31"), utc("2027-01-01"), true),
                new Agenda.Event("Yesterday", utc("2026-12-30"), utc("2026-12-31"), true),
                new Agenda.Event("Party", at("2026-12-31T21:00"), at("2027-01-01T02:00"), false),
                new Agenda.Event("Brunch", at("2027-01-01T10:30"), at("2027-01-01T12:00"), false));
        java.time.LocalDate today = java.time.LocalDate.parse("2026-12-31");
        for (String clock : new String[] {"2026-12-31T09:45", "2026-12-31T14:00"}) {
            assertEquals("[All day  Trash day, 3:00 PM  Dentist, 9:00 PM  Party]", Agenda.day(all, today, at(clock), CHICAGO).toString());
        }
        assertEquals("[All day  Trash day, 9:00 PM  Party]", Agenda.day(all, today, at("2026-12-31T22:00"), CHICAGO).toString());
        assertEquals("[All day  New Year, Ongoing  Party, 10:30 AM  Brunch]", Agenda.day(all, today.plusDays(1), at("2026-12-31T09:45"), CHICAGO).toString());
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
