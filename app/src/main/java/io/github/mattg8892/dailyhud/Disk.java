package io.github.mattg8892.dailyhud;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/** Small files in this app's private storage, written so that a crash never leaves half a file. */
final class Disk {

    private Disk() {}

    /** The file's text, or null when there is none. */
    static String read(File file) throws Exception {
        if (!file.exists()) return null;
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    static void write(File file, String text) throws Exception {
        File next = new File(file.getPath() + ".new");
        try (FileOutputStream out = new FileOutputStream(next)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
        Files.move(next.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    /** An unreadable file is set aside, never overwritten, so nothing in it is lost for good. */
    static void setAside(File file) {
        file.renameTo(new File(file.getPath() + ".unreadable-" + System.currentTimeMillis()));
    }
}
