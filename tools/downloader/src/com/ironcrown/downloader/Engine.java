package com.ironcrown.downloader;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Downloads a version: several parts at the same time, each going on from its last byte after a broken
 * connection, a pause or a restart of the phone. Plain Java, so that it can be tested without a phone.
 */
final class Engine {
    static final int LANES = 6;
    private static final int CONNECT_MS = 12000, READ_MS = 15000, LONGEST_WAIT_MS = 6000, DAMAGED_LIMIT = 5, GONE_LIMIT = 2;

    enum End { DONE, STOPPED, GONE, NO_SPACE, DAMAGED }

    private final Store store;
    private final Manifest manifest;
    private final String[] bases;
    private final Object wake = new Object();
    private final List<Manifest.Part> queue;
    private final Set<HttpURLConnection> open = new HashSet<HttpURLConnection>();
    private volatile boolean stopped;
    private volatile End failure;
    private long left;                       // bytes still to come
    private int offline;                     // lanes that wait for the network
    final long total;

    Engine(Store store, Manifest manifest, String[] bases) throws IOException {
        this.store = store;
        this.manifest = manifest;
        this.bases = bases;
        store.begin(manifest);
        queue = store.missing(manifest);
        left = store.remaining(manifest);
        total = store.total(manifest);
    }

    /** Runs until the version is complete, stop() is called, or nothing more can be done. */
    End run() throws InterruptedException {
        long need = left + store.unpackedSize(manifest) + (8 << 20);
        if (!queue.isEmpty() && store.freeSpace() < need) return End.NO_SPACE;
        List<Thread> lanes = new ArrayList<Thread>();
        for (int i = 0; i < Math.min(LANES, queue.size()); i++) {
            Thread t = new Thread("lane-" + i) {
                @Override
                public void run() {
                    for (Manifest.Part p; failure == null && !stopped && (p = take()) != null; ) {
                        End e = fetch(p);
                        if (e != End.DONE && e != End.STOPPED) fail(e);
                    }
                }
            };
            t.start();
            lanes.add(t);
        }
        for (Thread t : lanes) t.join();
        if (failure != null) return failure;
        if (stopped) return End.STOPPED;
        try {
            store.activate(manifest);
        } catch (IOException e) {
            return End.NO_SPACE;
        }
        return End.DONE;
    }

    void stop() {
        stopped = true;
        abort();
    }

    /** The network is back: do not sit out the waiting time. */
    void kick() {
        synchronized (wake) {
            wake.notifyAll();
        }
    }

    synchronized long done() {
        return Math.max(0, total - left);
    }

    synchronized boolean waiting() {
        return offline > 0 && open.isEmpty();
    }

    private void fail(End e) {
        failure = e;
        abort();
    }

    private void abort() {
        kick();
        List<HttpURLConnection> all;
        synchronized (this) {
            all = new ArrayList<HttpURLConnection>(open);
        }
        for (HttpURLConnection c : all) c.disconnect();
    }

    private Manifest.Part take() {
        synchronized (queue) {
            return queue.isEmpty() ? null : queue.remove(0);
        }
    }

    private synchronized void moved(long bytes) {
        left -= bytes;
    }

    /** One part, until it is here and proven correct. */
    private End fetch(Manifest.Part p) {
        File blob = store.part(p);
        int damaged = 0, wait = 0;
        int[] gone = new int[bases.length];              // how often each address did not have it
        for (int attempt = 0; !stopped && failure == null; attempt++) {
            long before = blob.length();
            boolean pause = false;
            if (before > p.size) {
                blob.delete();
                moved(-p.size);
                continue;
            }
            if (before < p.size) {
                try {
                    int at = attempt % bases.length;
                    for (int i = 0; i < bases.length && gone[at] >= GONE_LIMIT; i++) at = (at + 1) % bases.length;
                    if (gone[at] >= GONE_LIMIT) return End.GONE;     // nobody has it: replaced by a newer version meanwhile
                    int code = pull(bases[at] + "p/" + p.sha, blob, p.size);
                    if (code == 404 || code == 410) gone[at]++;
                    pause = code >= 300 && code != 404 && code != 410;   // not there: ask the next address at once
                } catch (IOException e) {
                    if (outOfSpace(e)) return End.NO_SPACE;
                    pause = true;
                }
            }
            if (blob.length() == p.size) {
                try {
                    if (store.unpack(manifest, p)) return End.DONE;
                } catch (IOException e) {
                    if (outOfSpace(e)) return End.NO_SPACE;
                    blob.delete();
                }
                moved(-p.size);
                if (++damaged >= DAMAGED_LIMIT) return End.DAMAGED;
                continue;
            }
            // as long as bytes keep coming the next try follows at once
            if (blob.length() > before) wait = 0;
            else if (pause) wait = Math.min(LONGEST_WAIT_MS, wait == 0 ? 700 : wait * 2);
            if (wait > 0) sleep(wait);
        }
        return End.STOPPED;
    }

    private static boolean outOfSpace(IOException e) {
        String s = String.valueOf(e.getMessage()) + e.getCause();
        return s.contains("ENOSPC") || s.contains("No space left");
    }

    private void sleep(int ms) {
        synchronized (this) {
            offline++;
        }
        try {
            synchronized (wake) {
                if (!stopped && failure == null) wake.wait(ms);
            }
        } catch (InterruptedException e) {
            stopped = true;
        } finally {
            synchronized (this) {
                offline--;
            }
        }
    }

    /** Appends to the file what is still missing from it; returns the HTTP code. */
    private int pull(String url, File to, long size) throws IOException {
        long from = to.length();
        HttpURLConnection c = open(url);
        if (from > 0) c.setRequestProperty("Range", "bytes=" + from + "-");
        synchronized (this) {
            if (stopped || failure != null) return 0;
            open.add(c);
        }
        try {
            int code = c.getResponseCode();
            if (code != 200 && code != 206) return code;
            boolean append = false;
            if (code == 206) {
                String range = c.getHeaderField("Content-Range");
                append = range != null && range.startsWith("bytes " + from + "-");
                if (!append) return 416;
            }
            InputStream in = c.getInputStream();
            FileOutputStream out = new FileOutputStream(to, append);
            try {
                if (!append && from > 0) moved(-from);        // the server ignored the range: from the start
                long at = append ? from : 0;
                byte[] buf = new byte[1 << 15];
                for (int n; at < size && !stopped && (n = in.read(buf, 0, (int) Math.min(buf.length, size - at))) > 0; at += n) {
                    out.write(buf, 0, n);
                    moved(n);
                }
            } finally {
                out.close();
            }
            return code;
        } finally {
            synchronized (this) {
                open.remove(c);
            }
            c.disconnect();
        }
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(CONNECT_MS);
        c.setReadTimeout(READ_MS);
        c.setUseCaches(false);
        c.setRequestProperty("Accept-Encoding", "identity");
        c.setRequestProperty("User-Agent", "GameDownloader");
        return c;
    }

    /** A small file, from the first address that answers. sha: null if it is not known beforehand. */
    static byte[] get(String[] bases, String name, String sha, int limit) throws IOException {
        IOException last = new IOException("no address");
        for (int round = 0; round < 2; round++) {
            for (String base : bases) {
                try {
                    HttpURLConnection c = open(base + name);
                    try {
                        if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
                        byte[] b = Store.bytes(c.getInputStream(), limit);
                        if (sha != null && !Store.hex(Store.sha256().digest(b)).equals(sha)) throw new IOException("damaged");
                        return b;
                    } finally {
                        c.disconnect();
                    }
                } catch (IOException e) {
                    last = e;
                }
            }
        }
        throw last;
    }
}
