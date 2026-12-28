package com.ironcrown.downloader;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONException;

import java.io.File;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/** The one place that knows the state of every game. Lives as long as the process; the screens only look at it. */
final class Hub {
    enum State { IDLE, STARTING, RUNNING, WAITING, PAUSED, FAILED }

    // where the first catalog comes from; the catalog itself may name more or other addresses
    static String[] BASES = {
            "https://raw.githubusercontent.com/danishalee444-jpg/sunehri-game/iron-crown/download/",
            "https://github.com/danishalee444-jpg/sunehri-game/raw/iron-crown/download/",
            "https://raw.githubusercontent.com/danishalee444-jpg/iron-crown/main/download/",      // should the game move there
    };
    private static Hub instance;

    final Context app;
    private final SharedPreferences prefs;
    private final File root;
    private final Map<String, Manifest> installed = new HashMap<String, Manifest>();
    private volatile Catalog catalog;
    private volatile boolean checking;
    private volatile boolean offline;        // the last look at the catalog failed
    private volatile Engine engine;
    private volatile String active;          // game being downloaded
    private volatile State state = State.IDLE;
    private volatile String problem = "";
    private volatile boolean pause;
    private volatile int changes;           // goes up whenever a screen has to look again
    private Thread worker;

    static synchronized Hub get(Context c) {
        if (instance == null) instance = new Hub(c.getApplicationContext());
        return instance;
    }

    static synchronized void forget() {
        instance = null;
    }

    private Hub(Context app) {
        this.app = app;
        prefs = app.getSharedPreferences("hub", Context.MODE_PRIVATE);
        root = new File(app.getNoBackupFilesDir(), "games");
        root.mkdirs();
        try {
            catalog = new Catalog(Store.read(new File(root, "catalog.json")), BASES);
        } catch (IOException first) {
            catalog = null;
        } catch (JSONException damaged) {
            catalog = null;
        }
    }

    Store store(String id) {
        return new Store(new File(root, id));
    }

    Catalog catalog() {
        return catalog;
    }

    int changes() {
        return changes;
    }

    boolean checking() {
        return checking;
    }

    boolean offline() {
        return offline;
    }

    // ---- versions

    synchronized Manifest installed(String id) {
        if (!installed.containsKey(id)) installed.put(id, store(id).installed());
        return installed.get(id);
    }

    boolean upToDate(Catalog.Game g) {
        Manifest m = installed(g.id);
        return m != null && hash(m.text).equals(g.manifest);
    }

    /** Files can vanish from a phone; the game is only started when all of them are there. */
    boolean playable(String id) {
        Manifest m = installed(id);
        return m != null && store(id).missing(m).isEmpty();
    }

    private static String hash(String text) {
        try {
            return Store.hex(Store.sha256().digest(text.getBytes("UTF-8")));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Asks the repository what is new. Network: not on the main thread. */
    boolean refresh() {
        checking = true;
        try {
            // the changing number gets past caches on the way
            String text = new String(Engine.get(BASES, "catalog.json?t=" + System.currentTimeMillis() / 60000, null, 1 << 20), "UTF-8");
            Catalog fresh = new Catalog(text, BASES);
            Store.write(new File(root, "catalog.json"), text);
            catalog = fresh;
            offline = false;
            changes++;
            return true;
        } catch (IOException e) {
            offline = true;
        } catch (JSONException e) {
            offline = true;
        } finally {
            checking = false;
        }
        return false;
    }

    /** The picture of a game, kept on the phone. Network: not on the main thread. */
    File art(Catalog.Game g) {
        if (g.art == null) return null;
        File f = new File(root, "art-" + g.art);
        if (f.exists()) return f;
        try {
            byte[] b = Engine.get(catalog.bases, "p/" + g.art, g.art, 4 << 20);
            File tmp = new File(root, "art.tmp");
            java.io.FileOutputStream out = new java.io.FileOutputStream(tmp);
            try {
                out.write(b);
            } finally {
                out.close();
            }
            File[] old = root.listFiles();
            if (old != null) for (File o : old) if (o.getName().startsWith("art-")) o.delete();
            return tmp.renameTo(f) ? f : null;
        } catch (IOException e) {
            return null;
        }
    }

    // ---- downloading

    State state(String id) {
        if (id.equals(active)) {
            Engine e = engine;
            return state == State.RUNNING && e != null && e.waiting() ? State.WAITING : state;
        }
        return id.equals(prefs.getString("paused", null)) ? State.PAUSED : State.IDLE;
    }

    String problem() {
        return problem;
    }

    /** {bytes here, bytes in all} of the running download. */
    long[] progress() {
        Engine e = engine;
        return e == null ? new long[]{0, 0} : new long[]{e.done(), e.total};
    }

    /** Bytes that starting or going on would fetch now. */
    long remaining(Catalog.Game g) {
        Store s = store(g.id);
        Manifest next = s.next();
        if (next != null && hash(next.text).equals(g.manifest)) return s.remaining(next);
        Manifest m = installed(g.id);
        if (m != null && hash(m.text).equals(g.manifest)) return s.remaining(m);
        return -1;                          // only known once its manifest is here
    }

    String wanted() {
        return prefs.getString("wanted", null);
    }

    void start(String id) {
        prefs.edit().putString("wanted", id).remove("paused").apply();
        Intent i = new Intent(app, DownloadService.class);
        app.startForegroundService(i);
    }

    void pause(String id) {
        prefs.edit().remove("wanted").putString("paused", id).apply();
        pause = true;
        final Engine e = engine;
        // closing connections counts as network use, which the main thread may not do
        if (e != null) new Thread("stop") {
            @Override
            public void run() {
                e.stop();
            }
        }.start();
    }

    void networkBack() {
        Engine e = engine;
        if (e != null) e.kick();
    }

    /** Starts the worker for the wanted game; done is called when it ends for whatever reason. */
    synchronized void work(final Runnable done) {
        final String id = wanted();
        if (id == null) {
            done.run();
            return;
        }
        if (worker != null) return;
        pause = false;
        problem = "";
        active = id;
        state = State.STARTING;
        worker = new Thread("download") {
            @Override
            public void run() {
                Hub.State end = Hub.State.FAILED;
                try {
                    end = download(id);
                } catch (InterruptedException e) {
                    end = Hub.State.PAUSED;
                } finally {
                    finish(id, end);
                    done.run();
                }
            }
        };
        worker.start();
    }

    private synchronized void finish(String id, State end) {
        engine = null;
        worker = null;
        installed.remove(id);
        state = end;
        SharedPreferences.Editor e = prefs.edit();
        if (end != State.PAUSED || pause) e.remove("wanted");
        if (end == State.FAILED) e.putString("paused", id);
        e.apply();
        if (end != State.FAILED) active = null;
        changes++;
    }

    private State download(String id) throws InterruptedException {
        for (int round = 0; round < 4 && !pause; round++) {
            if (!refresh() && catalog == null) return failed("Net nahi mila. Net chalu karke dobara dabayein.");
            Catalog.Game g = catalog.find(id);
            if (g == null) return failed("Yeh game ab list mein nahi hai.");
            if (g.needsApp > version()) return failed("Pehle Game Downloader ko update karein (upar button hai).");
            Manifest m = manifest(g);
            if (m == null) {
                if (pause) return State.PAUSED;
                state = State.WAITING;
                Thread.sleep(3000);
                round--;                    // no network is no reason to give up
                continue;
            }
            try {
                engine = new Engine(store(id), m, catalog.bases);
            } catch (IOException e) {
                return failed("Phone mein jagah kam hai.");
            }
            state = State.RUNNING;
            if (pause) return State.PAUSED;
            Engine.End end = engine.run();
            if (end == Engine.End.DONE) return State.IDLE;
            if (end == Engine.End.STOPPED) return State.PAUSED;
            if (end == Engine.End.NO_SPACE) {
                long mb = (store(id).remaining(m) + store(id).unpackedSize(m) >> 20) + 9;
                return failed("Phone mein jagah kam hai: " + mb + " MB khaali chahiye.");
            }
            if (end == Engine.End.DAMAGED) return failed("File kharaab aa rahi hai. Thodi der baad dobara dabayein.");
            // GONE: a newer version took its place; look again
        }
        return pause ? State.PAUSED : failed("Server par file nahi mili. Thodi der baad dobara dabayein.");
    }

    private State failed(String text) {
        problem = text;
        return State.FAILED;
    }

    private Manifest manifest(Catalog.Game g) {
        Manifest next = store(g.id).next(), now = installed(g.id);
        if (next != null && hash(next.text).equals(g.manifest)) return next;
        if (now != null && hash(now.text).equals(g.manifest)) return now;       // files to repair
        try {
            Manifest m = Manifest.parse(new String(Engine.get(catalog.bases, "p/" + g.manifest, g.manifest, 4 << 20), "UTF-8"));
            return m.game.equals(g.id) ? m : null;
        } catch (IOException e) {
            return null;
        } catch (JSONException e) {
            return null;
        }
    }

    synchronized void erase(String id) {
        if (worker != null) return;
        store(id).erase();
        installed.remove(id);
        active = null;
        changes++;
        prefs.edit().remove("paused").remove("wanted").apply();
    }

    int version() {
        try {
            return app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionCode;
        } catch (android.content.pm.PackageManager.NameNotFoundException e) {
            return 1;
        }
    }
}
