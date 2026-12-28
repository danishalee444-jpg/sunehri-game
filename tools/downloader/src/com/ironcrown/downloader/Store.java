package com.ironcrown.downloader;

import org.json.JSONException;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.zip.InflaterInputStream;

/**
 * What the phone holds of one game.
 *   files/   the game's files, named by their SHA-256; old and new versions share what is equal
 *   parts/   parts on their way, kept half finished so that a download goes on where it stopped
 *   installed.json   the version that can be played; replaced in one step when an update is complete
 *   next.json        the version being downloaded
 */
final class Store {
    private final File root, files, parts;

    Store(File root) {
        this.root = root;
        files = new File(root, "files");
        parts = new File(root, "parts");
        files.mkdirs();
        parts.mkdirs();
    }

    // ---- versions

    Manifest installed() {
        return load("installed.json");
    }

    Manifest next() {
        return load("next.json");
    }

    private Manifest load(String name) {
        File f = new File(root, name);
        if (!f.exists()) return null;
        try {
            return Manifest.parse(read(f));
        } catch (IOException e) {
            return null;
        } catch (JSONException e) {
            return null;
        }
    }

    void begin(Manifest m) throws IOException {
        Manifest old = next();
        if (old != null && old.text.equals(m.text)) return;
        write(new File(root, "next.json"), m.text);
        write(new File(root, "total"), String.valueOf(remaining(m)));
    }

    /** Bytes of the whole download, also after a restart in the middle. */
    long total(Manifest m) {
        long left = remaining(m);
        try {
            return Math.max(left, Long.parseLong(read(new File(root, "total"))));
        } catch (IOException e) {
            return left;
        } catch (NumberFormatException e) {
            return left;
        }
    }

    /** The new version becomes the one that is played. */
    void activate(Manifest m) throws IOException {
        if (!missing(m).isEmpty()) throw new IOException("incomplete");
        write(new File(root, "installed.json"), m.text);
        new File(root, "next.json").delete();
        new File(root, "total").delete();
    }

    /** Deletes files no version needs any more. Not while the game runs. */
    void clean() {
        Set<String> keep = new HashSet<String>();
        Set<String> keepParts = new HashSet<String>();
        Manifest a = installed(), b = next();
        if (a != null) for (Manifest.Entry e : a.files) keep.add(e.sha);
        if (b != null) {
            for (Manifest.Entry e : b.files) keep.add(e.sha);
            for (Manifest.Part p : b.parts) keepParts.add(p.sha);
        }
        sweep(files, keep);
        sweep(parts, keepParts);
    }

    private static void sweep(File dir, Set<String> keep) {
        File[] all = dir.listFiles();
        if (all != null) for (File f : all) if (!keep.contains(f.getName())) f.delete();
    }

    void erase() {
        new File(root, "installed.json").delete();
        new File(root, "next.json").delete();
        new File(root, "total").delete();
        clean();
    }

    // ---- files

    File file(Manifest.Entry e) {
        return new File(files, e.sha);
    }

    private boolean has(Manifest.Entry e) {
        File f = file(e);
        return f.length() == e.size && f.exists();
    }

    /** Parts that still have to come, the biggest first so that the last ones finish together. */
    List<Manifest.Part> missing(Manifest m) {
        List<Manifest.Part> out = new ArrayList<Manifest.Part>();
        for (Manifest.Part p : m.parts) {
            boolean need = false;
            for (int i : p.files) need |= !has(m.files[i]);
            if (!need) continue;
            int at = 0;
            while (at < out.size() && out.get(at).size >= p.size) at++;
            out.add(at, p);
        }
        return out;
    }

    /** Bytes still to download, not counting the halves already here. */
    long remaining(Manifest m) {
        long n = 0;
        for (Manifest.Part p : missing(m)) n += p.size - Math.min(p.size, part(p).length());
        return n;
    }

    long unpackedSize(Manifest m) {
        long n = 0;
        for (Manifest.Entry e : m.files) if (!has(e)) n += e.size;
        return n;
    }

    long freeSpace() {
        return root.getUsableSpace();
    }

    File part(Manifest.Part p) {
        return new File(parts, p.sha);
    }

    /** Checks a complete part and takes the files out of it. False if it was damaged on the way. */
    boolean unpack(Manifest m, Manifest.Part p) throws IOException {
        File blob = part(p);
        if (!hash(blob).equals(p.sha)) {
            blob.delete();
            return false;
        }
        InputStream in = new InflaterInputStream(new BufferedInputStream(new FileInputStream(blob), 1 << 16));
        try {
            byte[] buf = new byte[1 << 16];
            for (int i : p.files) {
                Manifest.Entry e = m.files[i];
                File tmp = new File(files, e.sha + "." + p.sha.substring(0, 8) + ".tmp");
                MessageDigest md = sha256();
                FileOutputStream out = new FileOutputStream(tmp);
                try {
                    for (long left = e.size; left > 0; ) {
                        int n = in.read(buf, 0, (int) Math.min(buf.length, left));
                        if (n < 0) throw new IOException("part too short");
                        out.write(buf, 0, n);
                        md.update(buf, 0, n);
                        left -= n;
                    }
                    out.getFD().sync();
                } finally {
                    out.close();
                }
                if (!hex(md.digest()).equals(e.sha)) {
                    tmp.delete();
                    throw new IOException("wrong file in part");
                }
                if (!tmp.renameTo(file(e))) throw new IOException("cannot store file");
            }
        } finally {
            in.close();
        }
        blob.delete();
        return true;
    }

    // ---- helpers

    static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }

    private static String hash(File f) throws IOException {
        MessageDigest md = sha256();
        InputStream in = new FileInputStream(f);
        try {
            byte[] buf = new byte[1 << 16];
            for (int n; (n = in.read(buf)) > 0; ) md.update(buf, 0, n);
        } finally {
            in.close();
        }
        return hex(md.digest());
    }

    static String read(File f) throws IOException {
        InputStream in = new FileInputStream(f);
        try {
            return new String(bytes(in, 4 << 20), "UTF-8");
        } finally {
            in.close();
        }
    }

    static byte[] bytes(InputStream in, int limit) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[1 << 14];
        for (int n; (n = in.read(buf)) > 0; ) {
            out.write(buf, 0, n);
            if (out.size() > limit) throw new IOException("too large");
        }
        return out.toByteArray();
    }

    /** Replaces a file in one step: after a power cut there is the old one or the new one, never half of it. */
    static void write(File f, String text) throws IOException {
        File tmp = new File(f.getPath() + ".tmp");
        FileOutputStream out = new FileOutputStream(tmp);
        try {
            out.write(text.getBytes("UTF-8"));
            out.getFD().sync();
        } finally {
            out.close();
        }
        if (!tmp.renameTo(f)) throw new IOException("cannot write " + f.getName());
    }
}
