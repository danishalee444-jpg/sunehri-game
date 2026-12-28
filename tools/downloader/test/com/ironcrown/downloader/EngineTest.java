package com.ironcrown.downloader;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.rules.Timeout;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.TimeUnit;
import java.util.zip.DeflaterOutputStream;

public class EngineTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();
    @Rule public Timeout limit = new Timeout(40, TimeUnit.SECONDS);   // a hang shows where it hangs
    private BadServer server;
    private Store store;
    private File root;
    private final Map<String, byte[]> game = new LinkedHashMap<String, byte[]>();

    @Before
    public void setUp() throws Exception {
        server = new BadServer();
        root = folder.newFolder("g");
        store = new Store(root);
        Random r = new Random(1);
        for (int i = 0; i < 14; i++) {
            byte[] b = new byte[60000 + r.nextInt(500000)];
            r.nextBytes(b);
            game.put("assets/" + i + ".bin", b);
        }
        game.put("index.html", "<html>one</html>".getBytes());
        game.put("empty.txt", new byte[0]);
    }

    /** Two files to a part, as the publisher would do it. */
    private Manifest publish(String version) throws Exception {
        StringBuilder files = new StringBuilder(), parts = new StringBuilder();
        String[] names = game.keySet().toArray(new String[0]);
        for (int i = 0; i < names.length; i += 2) {
            ByteArrayOutputStream blob = new ByteArrayOutputStream();
            DeflaterOutputStream z = new DeflaterOutputStream(blob);
            for (int k = i; k < i + 2; k++) {
                byte[] b = game.get(names[k]);
                z.write(b);
                files.append(k == 0 ? "" : ",").append("[\"" + names[k] + "\",\"" + sha(b) + "\"," + b.length + "]");
            }
            z.close();
            server.files.put("p/" + sha(blob.toByteArray()), blob.toByteArray());
            parts.append(i == 0 ? "" : ",").append("[\"" + sha(blob.toByteArray()) + "\"," + blob.size() + ",[" + i + "," + (i + 1) + "]]");
        }
        return Manifest.parse("{\"game\":\"iron-crown\",\"version\":\"" + version + "\",\"files\":[" + files + "],\"parts\":[" + parts + "]}");
    }

    private static String sha(byte[] b) {
        return Store.hex(Store.sha256().digest(b));
    }

    private Engine engine(Manifest m) throws Exception {
        return new Engine(store, m, new String[]{server.url()});
    }

    private void check(Manifest m) throws Exception {
        assertEquals(m.text, store.installed().text);
        for (Map.Entry<String, byte[]> e : game.entrySet()) {
            assertArrayEquals(e.getKey(), e.getValue(), Files.readAllBytes(store.file(m.find(e.getKey())).toPath()));
        }
        assertEquals(0, new File(root, "parts").list().length);
    }

    private static long size(Manifest m) {
        long n = 0;
        for (Manifest.Part p : m.parts) n += p.size;
        return n;
    }

    @Test
    public void clean() throws Exception {
        Manifest m = publish("1");
        Engine e = engine(m);
        assertEquals(Engine.End.DONE, e.run());
        check(m);
        assertEquals(size(m), server.sent.get());
        assertEquals(e.total, e.done());
    }

    @Test
    public void badNetworkLosesNothing() throws Exception {
        server.drop = 0.7;
        server.bytesPerSecond = 700000;     // without a limit the test would count what lies in the buffers of a cut line
        server.busy = 0.15;
        Manifest m = publish("1");
        assertEquals(Engine.End.DONE, engine(m).run());
        check(m);
        double extra = (double) server.sent.get() / size(m);
        System.out.println("bad network: " + server.requests.get() + " connections for " + m.parts.length + " parts, bytes sent / needed = " + extra);
        assertTrue("sent " + extra, extra < 1.05 && server.requests.get() > m.parts.length);
    }

    @Test
    public void goesOnAfterRestart() throws Exception {
        server.bytesPerSecond = 300000;
        Manifest m = publish("1");
        final Engine first = engine(m);
        Thread t = new Thread() {
            @Override
            public void run() {
                try {
                    Thread.sleep(900);
                } catch (InterruptedException e) { }
                first.stop();
            }
        };
        t.start();
        assertEquals(Engine.End.STOPPED, first.run());
        long got = first.done();
        assertTrue("got " + got, got > 200000 && got < size(m));
        assertEquals(null, store.installed());

        store = new Store(root);                          // a new process
        store.clean();                                    // what the home screen does
        server.bytesPerSecond = 0;
        Engine second = engine(store.next());
        assertEquals(got, second.done());
        assertEquals(first.total, second.total);
        assertEquals(Engine.End.DONE, second.run());
        check(m);
        assertTrue(server.sent.get() < size(m) * 1.05);
    }

    @Test
    public void waitsForTheNetwork() throws Exception {
        server.bytesPerSecond = 400000;
        Manifest m = publish("1");
        final Engine e = engine(m);
        final boolean[] waited = new boolean[1];
        final long[] at = new long[1];
        Thread t = new Thread() {
            @Override
            public void run() {
                try {
                    Thread.sleep(500);
                    server.cut();
                    Thread.sleep(2500);
                    waited[0] = e.waiting();
                    server.down = false;
                    server.bytesPerSecond = 0;
                    at[0] = System.nanoTime();
                    e.kick();
                } catch (Exception x) { }
            }
        };
        t.start();
        assertEquals(Engine.End.DONE, e.run());
        assertTrue(waited[0]);
        assertTrue("went on at once", System.nanoTime() - at[0] < 1500000000L);
        check(m);
    }

    @Test
    public void damagedPartComesAgain() throws Exception {
        Manifest m = publish("1");
        server.damageOnce.add("p/" + m.parts[1].sha);
        Engine e = engine(m);
        assertEquals(Engine.End.DONE, e.run());
        check(m);
        assertEquals(e.total, e.done());
    }

    @Test
    public void serverWithoutRanges() throws Exception {
        server.ignoreRange = true;
        server.drop = 0.4;
        Manifest m = publish("1");
        Engine e = engine(m);
        assertEquals(Engine.End.DONE, e.run());
        check(m);
        assertEquals(e.total, e.done());
    }

    @Test
    public void secondAddressHelps() throws Exception {
        Manifest m = publish("1");
        BadServer empty = new BadServer();
        assertEquals(Engine.End.DONE, new Engine(store, m, new String[]{empty.url(), "http://127.0.0.1:1/", server.url()}).run());
        check(m);
    }

    @Test
    public void emptyAddressDoesNotEndTheDownload() throws Exception {
        server.busy = 1;                                  // the good address turns everything away for a while
        Manifest m = publish("1");
        final Engine e = new Engine(store, m, new String[]{server.url(), new BadServer().url()});   // the other has nothing
        new Thread() {
            @Override
            public void run() {
                try {
                    Thread.sleep(3000);
                    server.busy = 0;
                    e.kick();
                } catch (InterruptedException x) { }
            }
        }.start();
        assertEquals(Engine.End.DONE, e.run());
        check(m);
    }

    @Test
    public void vanishedVersion() throws Exception {
        Manifest m = publish("1");
        server.files.clear();
        assertEquals(Engine.End.GONE, engine(m).run());
    }

    @Test
    public void updateBringsOnlyWhatChanged() throws Exception {
        Manifest one = publish("1");
        assertEquals(Engine.End.DONE, engine(one).run());
        byte[] oldPage = game.get("index.html");
        game.put("index.html", "<html>two</html>".getBytes());
        long before = server.sent.get();
        Manifest two = publish("2");
        Engine e = engine(two);
        // until the update is complete the old version is the one that is played
        assertEquals("1", store.installed().version);
        assertArrayEquals(oldPage, Files.readAllBytes(store.file(one.find("index.html")).toPath()));
        assertEquals(Engine.End.DONE, e.run());
        check(two);
        assertTrue("sent " + (server.sent.get() - before), server.sent.get() - before < 200);
        store.clean();
        assertFalse(store.file(one.find("index.html")).exists());
        check(two);
    }

    @Test
    public void lanesAddUp() throws Exception {
        server.bytesPerSecond = 500000;                   // what one connection gets
        Manifest m = publish("1");
        long t = System.nanoTime();
        assertEquals(Engine.End.DONE, engine(m).run());
        double speed = size(m) / ((System.nanoTime() - t) / 1e9);
        System.out.println("one connection 500 KB/s, engine " + Math.round(speed / 1000) + " KB/s");
        assertTrue("speed " + speed, speed > 1300000);
    }

    @Test
    public void repairsMissingFiles() throws Exception {
        Manifest m = publish("1");
        assertEquals(Engine.End.DONE, engine(m).run());
        assertTrue(store.file(m.files[3]).delete());
        assertEquals(1, store.missing(m).size());
        assertEquals(Engine.End.DONE, engine(m).run());
        check(m);
        assertNotNull(store.installed());
    }
}
