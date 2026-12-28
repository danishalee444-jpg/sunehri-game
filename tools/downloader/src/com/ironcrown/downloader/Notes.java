package com.ironcrown.downloader;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

/** Notifications. */
final class Notes {
    static final int PROGRESS = 1, NEWS = 2;

    private Notes() { }

    private static Notification.Builder base(Context c, String channel, String name, int importance) {
        NotificationManager m = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        m.createNotificationChannel(new NotificationChannel(channel, name, importance));
        Intent open = new Intent(c, HomeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return new Notification.Builder(c, channel).setSmallIcon(R.drawable.note).setColor(0xffc99a3c)
                .setContentIntent(PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }

    static Notification progress(Context c, String text, long done, long total) {
        return base(c, "download", "Download", NotificationManager.IMPORTANCE_LOW)
                .setContentTitle("Game Downloader").setContentText(text).setOngoing(true).setOnlyAlertOnce(true)
                .setProgress(1000, total == 0 ? 0 : (int) (done * 1000 / total), total == 0).build();
    }

    static Notification news(Context c, String title, String text) {
        return base(c, "news", "Naye update", NotificationManager.IMPORTANCE_DEFAULT)
                .setContentTitle(title).setContentText(text).setAutoCancel(true).build();
    }

    static void show(Context c, int id, Notification n) {
        ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).notify(id, n);
    }
}
