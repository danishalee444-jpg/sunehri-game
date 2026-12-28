package com.ironcrown.downloader;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.file.Files;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/** A web server that behaves like a bad mobile network. */
final class BadServer extends Thread {
    final AtomicLong sent = new AtomicLong();
    final AtomicInteger requests = new AtomicInteger();
    final Map<String, byte[]> files = Collections.synchronizedMap(new HashMap<String, byte[]>());
    volatile File dir;                       // answers from here what is not in files
    volatile int bytesPerSecond;             // per connection; 0 = unlimited
    volatile double drop;                    // chance that a connection breaks somewhere in the body
    volatile double busy;                    // chance of 503
    volatile boolean ignoreRange, down;
    final Set<String> damageOnce = Collections.synchronizedSet(new HashSet<String>());
    private final Random random = new Random(5);
    private final Set<Socket> open = Collections.synchronizedSet(new HashSet<Socket>());
    private final ServerSocket server;

    BadServer() throws IOException {
        super("server");
        server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        setDaemon(true);
        start();
    }

    String url() {
        return "http://127.0.0.1:" + server.getLocalPort() + "/";
    }

    void cut() throws IOException {
        down = true;
        for (Socket s : open.toArray(new Socket[0])) s.close();
    }

    @Override
    public void run() {
        while (true) {
            try {
                final Socket s = server.accept();
                Thread t = new Thread() {
                    @Override
                    public void run() {
                        open.add(s);
                        try {
                            answer(s);
                        } catch (Exception gone) {
                            // the other side left, or the line was cut
                        } finally {
                            open.remove(s);
                            try { s.close(); } catch (IOException e) { }
                        }
                    }
                };
                t.setDaemon(true);
                t.start();
            } catch (IOException e) {
                return;
            }
        }
    }

    private void answer(Socket s) throws Exception {
        if (down) return;
        BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), "ISO-8859-1"));
        String path = in.readLine().split(" ")[1].substring(1).replaceAll("\\?.*", "");
        long from = 0;
        boolean ranged = false;
        for (String h; (h = in.readLine()) != null && !h.isEmpty(); ) {
            if (h.toLowerCase().startsWith("range: bytes=") && !ignoreRange) {
                from = Long.parseLong(h.substring(13).split("-")[0]);
                ranged = true;
            }
        }
        requests.incrementAndGet();
        OutputStream out = s.getOutputStream();
        byte[] body = files.get(path);
        if (body == null && dir != null && new File(dir, path).isFile()) body = Files.readAllBytes(new File(dir, path).toPath());
        double r, q;
        synchronized (random) {
            r = random.nextDouble();
            q = random.nextDouble();
        }
        if (body == null || r < busy) {
            out.write(("HTTP/1.1 " + (body == null ? "404 Not Found" : "503 Busy") + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").getBytes());
            return;
        }
        if (damageOnce.remove(path)) {
            body = body.clone();
            body[body.length / 2] ^= 1;
        }
        out.write(((ranged ? "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes " + from + "-" + (body.length - 1) + "/" + body.length : "HTTP/1.1 200 OK")
                + "\r\nContent-Length: " + (body.length - from) + "\r\nConnection: close\r\n\r\n").getBytes());
        long end = body.length;
        if (q < drop) end = from + (long) ((body.length - from) * (q / drop));
        int step = bytesPerSecond == 0 ? 1 << 16 : Math.max(1024, bytesPerSecond / 50);
        for (int at = (int) from; at < end; ) {
            int n = (int) Math.min(step, end - at);
            out.write(body, at, n);
            out.flush();
            sent.addAndGet(n);
            at += n;
            if (bytesPerSecond > 0) Thread.sleep(1000L * n / bytesPerSecond);
        }
        if (end < body.length) s.setSoLinger(true, 0);       // a hard reset, as when the signal is lost
    }
}
