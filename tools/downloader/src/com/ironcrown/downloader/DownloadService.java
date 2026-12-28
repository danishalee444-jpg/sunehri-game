package com.ironcrown.downloader;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

/** Keeps the download running, at full speed, while the screen is off or another app is open. */
public class DownloadService extends Service {
    private final Handler main = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock wifi;
    private ConnectivityManager.NetworkCallback network;
    private Hub hub;
    private String game;

    @Override
    @SuppressWarnings("deprecation") // the newer wifi mode only works with the screen on
    public void onCreate() {
        super.onCreate();
        hub = Hub.get(this);
        cpu = ((PowerManager) getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "downloader:cpu");
        cpu.setReferenceCounted(false);
        wifi = ((WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "downloader:wifi");
        wifi.setReferenceCounted(false);
        network = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network n) {
                hub.networkBack();
            }
        };
        ((ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE)).registerDefaultNetworkCallback(network);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        try {
            startForeground(Notes.PROGRESS, Notes.progress(this, "Download shuru ho raha hai", 0, 0));
        } catch (IllegalStateException refused) {
            stopSelf();                     // restarted by the system in the background: goes on when the app is opened
            return START_NOT_STICKY;
        }
        game = hub.wanted();
        cpu.acquire(6 * 3600 * 1000L);
        wifi.acquire();
        hub.work(new Runnable() {
            @Override
            public void run() {
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        end();
                    }
                });
            }
        });
        main.removeCallbacks(tick);
        main.post(tick);
        return START_STICKY;
    }

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (game == null) return;
            long[] p = hub.progress();
            Hub.State s = hub.state(game);
            Notification n = Notes.progress(DownloadService.this,
                    s == Hub.State.WAITING ? "Net ka intezaar - jitna aa gaya, surakshit hai" : p[1] == 0 ? "Download shuru ho raha hai" : Text.mb(p[0]) + " / " + Text.mb(p[1]) + " MB",
                    p[0], p[1]);
            Notes.show(DownloadService.this, Notes.PROGRESS, n);
            main.postDelayed(this, 1000);
        }
    };

    private void end() {
        main.removeCallbacks(tick);
        stopForeground(true);
        if (game != null && !HomeActivity.visible) {
            Catalog c = hub.catalog();
            Catalog.Game g = c == null ? null : c.find(game);
            if (g != null && hub.state(game) == Hub.State.IDLE && hub.upToDate(g)) Notes.show(this, Notes.NEWS, Notes.news(this, g.title + " " + g.version + " taiyar hai", "Khelne ke liye dabayein"));
            else if (hub.state(game) == Hub.State.FAILED) Notes.show(this, Notes.NEWS, Notes.news(this, "Download ruk gaya", hub.problem()));
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        main.removeCallbacks(tick);
        ((ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE)).unregisterNetworkCallback(network);
        if (cpu.isHeld()) cpu.release();
        if (wifi.isHeld()) wifi.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
