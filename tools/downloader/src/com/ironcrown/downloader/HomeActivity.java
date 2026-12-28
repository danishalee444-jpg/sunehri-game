package com.ironcrown.downloader;

import android.Manifest.permission;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.util.ArrayDeque;

/** The only screen besides the game: what there is, download, update, play. */
public class HomeActivity extends Activity {
    private static final int INK = 0xfff3ead8, DIM = 0xffb3a892, GOLD = 0xffe0b04c, DARK = 0xff14110f;
    static boolean visible;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Hub hub;
    private LinearLayout list;
    private TextView banner;
    private Card[] cards = new Card[0];
    private String shown = "";

    /** The views of one game. */
    private final class Card {
        Catalog.Game game;
        ImageView art;
        TextView facts, status, notes, erase;
        ProgressView bar;
        Button main, second;
        final ArrayDeque<long[]> samples = new ArrayDeque<long[]>();
        long toFetch = -1;
        float part = -1;                // how much of a stopped download is here
        boolean playable, current;
        int seen = -1;                  // hub.changes() when this was worked out
        Hub.State last;
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        hub = Hub.get(this);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(DARK);
        scroll.setFillViewport(true);
        LinearLayout page = column();
        page.setPadding(0, 0, 0, dp(28));
        scroll.addView(page);
        banner = text(15, 0xff14110f, true);
        banner.setBackgroundColor(GOLD);
        banner.setPadding(dp(20), dp(14), dp(20), dp(14));
        banner.setVisibility(View.GONE);
        banner.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                open(hub.catalog().appUrl);
            }
        });
        page.addView(banner);
        list = column();
        page.addView(list, new LinearLayout.LayoutParams(-1, -2));
        TextView look = link("Naya update dekhein");
        look.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                look(true);
            }
        });
        page.addView(look);
        setContentView(scroll);
        UpdateJob.schedule(this);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{permission.POST_NOTIFICATIONS}, 1);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        for (Card c : cards) c.seen = -1;
        String wanted = hub.wanted();
        if (wanted != null) hub.start(wanted);         // the phone had stopped the download: go on
        look(false);
        handler.post(tick);
    }

    @Override
    protected void onPause() {
        visible = false;
        handler.removeCallbacks(tick);
        super.onPause();
    }

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            render();
            handler.postDelayed(this, 300);
        }
    };

    private void look(final boolean asked) {
        if (hub.checking()) return;
        new Thread("catalog") {
            @Override
            public void run() {
                final boolean ok = hub.refresh();
                handler.post(new Runnable() {
                    @Override
                    public void run() {
                        if (!asked) return;
                        boolean news = false;
                        if (ok) for (Catalog.Game g : hub.catalog().games) news |= !hub.upToDate(g);
                        say(!ok ? "Net nahi mila" : news ? "Naya version hai" : "Sab kuch naya hai");
                    }
                });
            }
        }.start();
    }

    // ---- drawing the state

    void render() {
        Catalog c = hub.catalog();
        if (c == null) {
            if (!shown.equals(hub.checking() ? "looking" : "none")) {
                shown = hub.checking() ? "looking" : "none";
                list.removeAllViews();
                TextView t = text(17, INK, false);
                t.setPadding(dp(24), dp(120), dp(24), dp(24));
                t.setGravity(Gravity.CENTER);
                t.setText(hub.checking() ? "Game dhoondh raha hoon..." : "Net nahi mila.\nNet chalu karke neeche dabayein.");
                list.addView(t);
            }
            return;
        }
        if (!shown.equals(c.text)) {
            shown = c.text;
            list.removeAllViews();
            cards = new Card[c.games.length];
            for (int i = 0; i < cards.length; i++) list.addView(build(cards[i] = new Card(), c.games[i]));
            boolean old = c.appCode > hub.version();
            banner.setVisibility(old ? View.VISIBLE : View.GONE);
            banner.setText("Game Downloader ka naya version aaya hai. Lene ke liye yahan dabayein.");
        }
        for (Card card : cards) render(card);
    }

    private void render(Card c) {
        final Catalog.Game g = c.game;
        Hub.State s = hub.state(g.id);
        if (s != c.last || c.seen != hub.changes()) {
            c.seen = hub.changes();
            c.playable = hub.playable(g.id);
            c.current = c.playable && hub.upToDate(g);
            c.toFetch = hub.remaining(g);
            Manifest next = c.toFetch < 0 ? null : hub.store(g.id).next();
            c.part = next == null ? -1 : 1 - (float) c.toFetch / Math.max(1, hub.store(g.id).total(next));
            c.samples.clear();
            c.last = s;
            boolean idle = s == Hub.State.IDLE || s == Hub.State.PAUSED || s == Hub.State.FAILED;
            if (idle && !GameActivity.running) hub.store(g.id).clean();
        }
        Manifest have = hub.installed(g.id);
        c.facts.setText("Version " + g.version + (g.date.isEmpty() ? "" : "  ·  " + g.date) + "  ·  " + Text.mb(g.size) + " MB");
        boolean busy = s == Hub.State.RUNNING || s == Hub.State.WAITING || s == Hub.State.STARTING;
        String left = c.toFetch >= 0 ? Text.mb(c.toFetch) + " MB" : "";
        String status = "", main;
        float part = -1;
        if (busy) {
            long[] p = hub.progress();
            part = p[1] == 0 ? 0 : (float) p[0] / p[1];
            main = "Rokiye";
            if (s == Hub.State.WAITING) {
                status = "Net ka intezaar. Jitna aa gaya, surakshit hai.";
                c.samples.clear();
            } else if (p[1] == 0) status = "Shuru ho raha hai...";
            else status = (int) (part * 100) + "%  ·  " + Text.mb(p[0]) + " / " + Text.mb(p[1]) + " MB" + pace(c, p);
        } else if (c.current) {
            main = "Khelein";
            status = "Taiyar hai. Net ke bina bhi chalega.";
        } else if (s == Hub.State.PAUSED || s == Hub.State.FAILED) {
            main = "Aage badhaayein" + (left.isEmpty() ? "" : "  ·  " + left + " baaki");
            status = s == Hub.State.FAILED && !hub.problem().isEmpty() ? hub.problem() : "Ruka hua hai. Wahin se aage chalega.";
            part = c.part;
        } else if (c.playable) {
            main = "Update karein  ·  " + g.version;
            status = "Aapke paas version " + have.version + " hai. Sirf badli hui files aayengi.";
        } else if (have != null) {
            main = "Theek karein" + (left.isEmpty() ? "" : "  ·  " + left);
            status = "Game ki kuch files gayab hain.";
        } else {
            main = "Download  ·  " + Text.mb(g.download) + " MB";
            status = "";
        }
        put(c.main, main);
        put(c.status, status);
        c.status.setVisibility(status.isEmpty() ? View.GONE : View.VISIBLE);
        c.bar.setVisibility(part < 0 ? View.GONE : View.VISIBLE);
        if (part >= 0) c.bar.set(part, !busy || s == Hub.State.WAITING);
        c.second.setVisibility(c.playable && !c.current ? View.VISIBLE : View.GONE);
        if (have != null) put(c.second, "Version " + have.version + " khelein");
        c.erase.setVisibility(have != null && !busy ? View.VISIBLE : View.GONE);
    }

    /** Speed over the last seconds, and how long it still takes. */
    private static String pace(Card c, long[] p) {
        long now = SystemClock.elapsedRealtime();
        if (!c.samples.isEmpty() && p[0] < c.samples.peekLast()[1]) c.samples.clear();
        c.samples.add(new long[]{now, p[0]});
        while (now - c.samples.peek()[0] > 5000) c.samples.poll();
        long[] first = c.samples.peek();
        if (now - first[0] < 1200) return "";
        double speed = (p[0] - first[1]) * 1000.0 / (now - first[0]);
        if (speed < 500) return "";
        return "\n" + Text.speed(speed) + "  ·  " + Text.time((p[1] - p[0]) / speed);
    }

    private static void put(TextView v, String s) {
        if (!s.contentEquals(v.getText())) v.setText(s);
    }

    // ---- actions

    private void press(Card c) {
        Hub.State s = hub.state(c.game.id);
        if (s == Hub.State.RUNNING || s == Hub.State.WAITING || s == Hub.State.STARTING) hub.pause(c.game.id);
        else if (c.current) play(c.game);
        else hub.start(c.game.id);
        c.seen = -1;
        render();
    }

    private void play(Catalog.Game g) {
        if (!hub.playable(g.id)) return;
        startActivity(new Intent(this, GameActivity.class).putExtra("game", g.id));
    }

    private void erase(final Card c) {
        new AlertDialog.Builder(this).setTitle(c.game.title + " hataayein?")
                .setMessage("Game ki files hat jaayengi. Aapka khela hua (save) bacha rahega. Dobara khelne ke liye phir se download karna hoga.")
                .setNegativeButton("Rehne dein", null)
                .setPositiveButton("Hataayein", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int which) {
                        hub.erase(c.game.id);
                        render();
                    }
                }).show();
    }

    private void open(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (ActivityNotFoundException none) {
            say("Browser nahi mila");
        }
    }

    private void say(String s) {
        Toast.makeText(this, s, Toast.LENGTH_SHORT).show();
    }

    // ---- building the views

    private View build(final Card c, final Catalog.Game g) {
        c.game = g;
        LinearLayout box = column();
        c.art = new ImageView(this);
        c.art.setScaleType(ImageView.ScaleType.CENTER_CROP);
        c.art.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0xff4a2320, DARK}));
        FrameLayout hero = new FrameLayout(this);
        hero.addView(c.art, new FrameLayout.LayoutParams(-1, -1));
        View fade = new View(this);
        fade.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0x0014110f, DARK}));
        hero.addView(fade, new FrameLayout.LayoutParams(-1, dp(110), Gravity.BOTTOM));
        int width = Math.min(getResources().getDisplayMetrics().widthPixels, dp(620));
        box.addView(hero, new LinearLayout.LayoutParams(-1, width * 3 / 4));
        LinearLayout body = column();
        body.setPadding(dp(20), 0, dp(20), dp(8));
        TextView title = text(34, INK, true);
        title.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
        title.setText(g.title);
        body.addView(title);
        TextView line = text(16, INK, false);
        line.setText(g.line);
        body.addView(line, below(4));
        c.facts = text(14, DIM, false);
        body.addView(c.facts, below(8));
        c.bar = new ProgressView(this);
        LinearLayout.LayoutParams bar = below(18);
        bar.height = dp(12);
        body.addView(c.bar, bar);
        c.status = text(15, INK, false);
        c.status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_NONE);
        body.addView(c.status, below(10));
        c.main = button(GOLD, 0xff1b1510);
        c.main.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                press(c);
            }
        });
        LinearLayout.LayoutParams wide = below(16);
        wide.height = dp(56);
        body.addView(c.main, wide);
        c.second = button(0xff2b2724, INK);
        c.second.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                play(g);
            }
        });
        LinearLayout.LayoutParams wide2 = below(10);
        wide2.height = dp(52);
        body.addView(c.second, wide2);
        if (g.notes.length > 0) {
            TextView head = text(15, GOLD, true);
            head.setText("Version " + g.version + " mein naya");
            body.addView(head, below(24));
            c.notes = text(15, INK, false);
            StringBuilder s = new StringBuilder();
            for (String n : g.notes) s.append(s.length() == 0 ? "" : "\n").append("•  ").append(n);
            c.notes.setText(s);
            c.notes.setLineSpacing(dp(4), 1);
            body.addView(c.notes, below(6));
        }
        c.erase = link("Game hataayein");
        c.erase.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                erase(c);
            }
        });
        c.erase.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        c.erase.setPadding(0, 0, 0, 0);
        body.addView(c.erase, below(8));
        box.addView(body);
        new Thread("art") {
            @Override
            public void run() {
                File f = hub.art(g);
                final Bitmap b = f == null ? null : BitmapFactory.decodeFile(f.getPath());
                if (b != null) handler.post(new Runnable() {
                    @Override
                    public void run() {
                        c.art.setImageBitmap(b);
                    }
                });
            }
        }.start();
        return box;
    }

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    private TextView text(int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setTextSize(sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private TextView link(String s) {
        TextView t = text(15, DIM, false);
        t.setText(s);
        t.setGravity(Gravity.CENTER);
        t.setMinHeight(dp(48));
        t.setPadding(dp(20), 0, dp(20), 0);
        return t;
    }

    private Button button(int fill, int ink) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setTextSize(18);
        b.setTextColor(ink);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setStateListAnimator(null);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(fill);
        shape.setCornerRadius(dp(12));
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x40ffffff), shape, null));
        return b;
    }

    private LinearLayout.LayoutParams below(int space) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
        p.topMargin = dp(space);
        return p;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
