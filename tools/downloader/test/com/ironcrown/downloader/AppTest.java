package com.ironcrown.downloader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.app.NotificationManager;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebResourceResponse;
import android.widget.TextView;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.android.controller.ServiceController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** The whole app, with the real files of the repository, from the first start to the running game. */
@RunWith(RobolectricTestRunner.class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = 34, qualifiers = "w393dp-h852dp-xxhdpi")
public class AppTest {
    private static final File DOWNLOAD = new File("../../download"), SHOTS = new File("../../dist/downloader-shots");
    private BadServer server;
    private Application app;
    private ActivityController<HomeActivity> home;
    private ServiceController<DownloadService> service;

    @Before
    public void setUp() throws Exception {
        SHOTS.mkdirs();
        server = new BadServer();
        app = RuntimeEnvironment.getApplication();
        shadowOf(app.getPackageManager()).getInternalMutablePackageInfo(app.getPackageName()).versionCode = 1;
        Hub.forget();
        Hub.BASES = new String[]{server.url()};
        serve(new String(Files.readAllBytes(new File(DOWNLOAD, "catalog.json").toPath()), StandardCharsets.UTF_8));
        home = Robolectric.buildActivity(HomeActivity.class);
    }

    @After
    public void tearDown() {
        Hub.BASES = new String[]{server.url()};
    }

    /** The catalog as the repository has it, but with this test's server as the address. */
    private void serve(String catalog) {
        server.dir = DOWNLOAD;
        server.files.put("catalog.json", catalog.replaceAll("\"bases\": \\[[^\\]]*\\]", "\"bases\": [\"" + server.url() + "\"]").getBytes(StandardCharsets.UTF_8));
    }

    private interface Check { boolean ok(); }

    private void until(String what, Check c) throws Exception {
        long end = System.currentTimeMillis() + 40000;
        while (!c.ok()) {
            if (System.currentTimeMillis() > end) throw new AssertionError("waited in vain for: " + what + "; the screen says: " + words());
            Thread.sleep(20);
            shadowOf(Looper.getMainLooper()).idle();
            home.get().render();
        }
    }

    private String words() {
        return words(home.get().getWindow().getDecorView()).toString();
    }

    private static StringBuilder words(View v) {
        StringBuilder s = new StringBuilder();
        if (v.getVisibility() != View.VISIBLE) return s;
        if (v instanceof TextView) s.append(((TextView) v).getText()).append(" | ");
        if (v instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) s.append(words(((ViewGroup) v).getChildAt(i)));
        return s;
    }

    private static View find(View v, String text) {
        if (v.getVisibility() != View.VISIBLE) return null;
        if (v instanceof TextView && ((TextView) v).getText().toString().startsWith(text)) return v;
        if (v instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) {
            View f = find(((ViewGroup) v).getChildAt(i), text);
            if (f != null) return f;
        }
        return null;
    }

    private void press(String text) {
        View v = find(home.get().getWindow().getDecorView(), text);
        assertNotNull("no button " + text + " on: " + words(), v);
        v.performClick();
        Intent i = shadowOf(app).getNextStartedService();
        if (i != null && i.getComponent().getClassName().endsWith("DownloadService")) {
            service = Robolectric.buildService(DownloadService.class, i).create();
            service.get().onStartCommand(i, 0, 1);
        }
    }

    private void shot(String name) throws Exception {
        View v = home.get().getWindow().getDecorView();
        int w = app.getResources().getDisplayMetrics().widthPixels, h = app.getResources().getDisplayMetrics().heightPixels;
        v.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
        v.layout(0, 0, w, h);
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        v.draw(new Canvas(b));
        FileOutputStream out = new FileOutputStream(new File(SHOTS, name + ".png"));
        b.compress(Bitmap.CompressFormat.PNG, 100, out);
        out.close();
    }

    @Test
    public void firstStartToPlaying() throws Exception {
        home.setup();
        until("game list", new Check() { public boolean ok() { return words().contains("Download  ·"); } });
        Thread.sleep(700);
        until("picture", new Check() { public boolean ok() { return true; } });
        shot("1-new");

        server.bytesPerSecond = 1500000;
        press("Download");
        until("progress", new Check() { public boolean ok() { return Hub.get(app).progress()[0] > 9000000; } });
        shot("2-loading");
        assertTrue(words(), words().contains("Rokiye") && words().contains("MB"));

        // pause, and open the app anew as after a restart of the phone
        press("Rokiye");
        until("pause", new Check() { public boolean ok() { return words().contains("Aage badhaayein"); } });
        shot("3-paused");
        long sent = server.sent.get();
        home.pause().stop().destroy();
        Hub.forget();
        home = Robolectric.buildActivity(HomeActivity.class).setup();
        until("paused after restart", new Check() { public boolean ok() { return words().contains("Aage badhaayein") && words().contains("Wahin se"); } });

        // the line goes dead in the middle
        press("Aage badhaayein");
        final long base = Hub.get(app).progress()[0];
        until("going on", new Check() { public boolean ok() { return Hub.get(app).progress()[0] > 14000000; } });
        assertTrue("went on from where it was", sent > 8000000);
        server.cut();
        until("waiting", new Check() { public boolean ok() { return words().contains("intezaar"); } });
        shot("4-waiting");
        server.down = false;
        server.bytesPerSecond = 0;
        Hub.get(app).networkBack();
        until("ready", new Check() { public boolean ok() { return words().contains("Khelein"); } });
        shot("5-ready");
        Catalog.Game g = Hub.get(app).catalog().games[0];
        System.out.println("whole download: needed " + g.download + ", sent " + server.sent.get() + " bytes");
        assertTrue(server.sent.get() < g.download * 1.06);

        press("Khelein");
        Intent play = shadowOf(app).getNextStartedActivity();
        if (play == null) play = shadowOf(home.get()).getNextStartedActivity();
        assertEquals(GameActivity.class.getName(), play.getComponent().getClassName());
        ActivityController<GameActivity> game = Robolectric.buildActivity(GameActivity.class, play).setup();
        assertEquals("https://iron-crown.invalid/index.html", shadowOf(web(game.get())).getLastLoadedUrl());
        WebResourceResponse page = game.get().serve("iron-crown.invalid", "/index.html");
        assertEquals("text/html", page.getMimeType());
        assertTrue(new String(Store.bytes(page.getData(), 1 << 20), "UTF-8").contains("<canvas"));
        assertEquals(404, game.get().serve("iron-crown.invalid", "/../installed.json").getStatusCode());
        assertEquals(404, game.get().serve("example.com", "/index.html").getStatusCode());
        game.pause().stop().destroy();
        assertFalse(GameActivity.running);
    }

    private static android.webkit.WebView web(GameActivity a) {
        return (android.webkit.WebView) ((ViewGroup) a.findViewById(android.R.id.content)).getChildAt(0);
    }

    @Test
    public void updateIsAnnouncedAndSmall() throws Exception {
        home.setup();
        until("game list", new Check() { public boolean ok() { return words().contains("Download  ·"); } });
        press("Download");
        until("ready", new Check() { public boolean ok() { return words().contains("Khelein"); } });

        // a new version with one changed file
        final Manifest one = Hub.get(app).installed("iron-crown");
        byte[] css = "body{}".getBytes(), blob;
        java.io.ByteArrayOutputStream z = new java.io.ByteArrayOutputStream();
        java.util.zip.DeflaterOutputStream d = new java.util.zip.DeflaterOutputStream(z);
        d.write(css);
        d.close();
        blob = z.toByteArray();
        org.json.JSONObject m = new org.json.JSONObject(one.text);
        int at = -1;
        for (int i = 0; i < one.files.length; i++) if (one.files[i].path.equals("css/game.css")) at = i;
        String sha = Store.hex(Store.sha256().digest(css)), part = Store.hex(Store.sha256().digest(blob));
        m.put("version", "9.9");
        m.getJSONArray("files").put(at, new org.json.JSONArray("[\"css/game.css\",\"" + sha + "\"," + css.length + "]"));
        m.getJSONArray("parts").put(new org.json.JSONArray("[\"" + part + "\"," + blob.length + ",[" + at + "]]"));
        // the part that still holds the old css is no longer listed with it
        org.json.JSONArray parts = m.getJSONArray("parts");
        for (int i = 0; i < parts.length() - 1; i++) {
            org.json.JSONArray files = parts.getJSONArray(i).getJSONArray(2);
            for (int k = 0; k < files.length(); k++) if (files.getInt(k) == at) { parts.remove(i); i--; break; }
        }
        // (its other files are already on the phone, only a new installation would miss them)
        byte[] text = m.toString().getBytes("UTF-8");
        String hash = Store.hex(Store.sha256().digest(text));
        server.files.put("p/" + hash, text);
        server.files.put("p/" + part, blob);
        String c = new String(server.files.get("catalog.json"), "UTF-8");
        c = c.replaceAll("\"manifest\": \"[0-9a-f]+\"", "\"manifest\": \"" + hash + "\"").replaceAll("\"version\": \"[^\"]+\"", "\"version\": \"9.9\"");
        server.files.put("catalog.json", c.getBytes("UTF-8"));

        // the app is closed; the job finds the update and tells it once
        home.pause();
        UpdateJob job = Robolectric.buildService(UpdateJob.class).create().get();
        NotificationManager notes = app.getSystemService(NotificationManager.class);
        notes.cancelAll();
        job.look();
        assertEquals(1, shadowOf(notes).size());
        notes.cancelAll();
        job.look();
        assertEquals(0, shadowOf(notes).size());

        home.resume();
        until("offer", new Check() { public boolean ok() { return words().contains("Update karein  ·  9.9") && words().contains("khelein"); } });
        shot("6-update");
        long before = server.sent.get();
        press("Update karein");
        until("new version", new Check() { public boolean ok() { Manifest now = Hub.get(app).installed("iron-crown"); return now != null && now.version.equals("9.9") && words().contains("Khelein"); } });
        System.out.println("update cost " + (server.sent.get() - before) + " bytes");
        assertTrue("sent " + (server.sent.get() - before), server.sent.get() - before < 60000);
    }

    @Test
    public void withoutNetwork() throws Exception {
        server.down = true;
        home.setup();
        until("message", new Check() { public boolean ok() { return words().contains("Net nahi mila"); } });
        shot("7-offline");
        server.down = false;
        press("Naya update dekhein");
        until("game list", new Check() { public boolean ok() { return words().contains("Download  ·"); } });
        assertNull(Hub.get(app).installed("iron-crown"));
    }

    @Test
    public void newAppVersionIsOffered() throws Exception {
        String c = new String(server.files.get("catalog.json"), "UTF-8");
        server.files.put("catalog.json", c.replaceAll("\"code\": \\d+", "\"code\": 99").getBytes("UTF-8"));
        home.setup();
        until("banner", new Check() { public boolean ok() { return words().contains("Game Downloader ka naya version"); } });
        press("Game Downloader ka");
        Intent i = shadowOf(app).getNextStartedActivity();
        if (i == null) i = shadowOf(home.get()).getNextStartedActivity();
        assertEquals("https://github.com/danishalee444-jpg/sunehri-game/raw/iron-crown/GameDownloader.apk", i.getDataString());
    }
}
